import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { Injectable, ServiceUnavailableException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

const MIGRATION_LOCK_ID = 831_204_771;

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool | null;
  private readonly transactionContext = new AsyncLocalStorage<{ client: PoolClient; failed: boolean; afterCommit: Array<() => Promise<void>>; afterRollback: Array<() => Promise<void>> }>();

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    this.pool = connectionString
      ? new Pool({
          connectionString,
          max: Number(process.env.DB_POOL_SIZE ?? 10),
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: 5_000,
          application_name: "helpdesk-api",
        })
      : null;
  }

  async onModuleInit(): Promise<void> {
    if (!this.pool) return;
    await this.pool.query("SELECT 1");
    await this.runMigrations();
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  async query<T extends QueryResultRow = QueryResultRow>(sql: string, values: unknown[] = []): Promise<QueryResult<T>> {
    if (!this.pool) throw new ServiceUnavailableException("Database is not configured.");
    return (this.transactionContext.getStore()?.client ?? this.pool).query<T>(sql, values as never[]);
  }

  async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const active = this.transactionContext.getStore();
    if (active) {
      try { return await operation(active.client); }
      catch (error) { active.failed = true; throw error; }
    }
    if (!this.pool) throw new ServiceUnavailableException("Database is not configured.");
    const client = await this.pool.connect();

    const context = { client, failed: false, afterCommit: [] as Array<() => Promise<void>>, afterRollback: [] as Array<() => Promise<void>> };
    let result: T;
    try {
      await client.query("BEGIN");
      result = await this.transactionContext.run(context, () => operation(client));
      if (context.failed) throw new Error('A nested operation failed; transaction rolled back.');
      await client.query("COMMIT");

    } catch (error) {
      await client.query("ROLLBACK");
      for (const effect of context.afterRollback) await effect().catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    for (const effect of context.afterCommit) await effect().catch(error => console.error("Post-commit notification failed", error instanceof Error ? error.message : "Unknown error"));
    return result;
  }

  async afterRollback(effect: () => Promise<void>): Promise<void> {
    this.transactionContext.getStore()?.afterRollback.push(effect);
  }

  async afterCommit(effect: () => Promise<void>): Promise<void> {
    const context = this.transactionContext.getStore();
    if (context) { context.afterCommit.push(effect); return; }
    await effect();
  }

  async isReady(): Promise<boolean> {
    if (!this.pool) return false;
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  private async runMigrations(): Promise<void> {
    if (!this.pool) return;
    const migrationsPath = join(process.cwd(), "migrations");
    const files = (await readdir(migrationsPath))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/i.test(file))
      .sort();
    const client = await this.pool.connect();

    try {
      await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
      await client.query(`
        CREATE TABLE IF NOT EXISTS helpdesk_schema_migrations (
          migration_id text PRIMARY KEY,
          checksum char(64) NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      const applied = await client.query<{ migration_id: string; checksum: string }>(
        "SELECT migration_id, checksum FROM helpdesk_schema_migrations",
      );
      const appliedById = new Map(applied.rows.map((row) => [row.migration_id, row.checksum]));

      for (const file of files) {
        const sql = await readFile(join(migrationsPath, file), "utf8");
        const checksum = createHash("sha256").update(sql).digest("hex");
        const previousChecksum = appliedById.get(file);
        if (previousChecksum) {
          if (previousChecksum !== checksum) throw new Error(`Applied migration ${file} has changed.`);
          continue;
        }

        await client.query("BEGIN");
        try {
          await client.query(sql);
          await client.query(
            "INSERT INTO helpdesk_schema_migrations (migration_id, checksum) VALUES ($1, $2)",
            [file, checksum],
          );
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      }
    } finally {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
      } finally {
        client.release();
      }
    }
  }
}
