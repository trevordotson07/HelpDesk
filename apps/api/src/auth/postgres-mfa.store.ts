import { Injectable } from "@nestjs/common";
import { AuthenticationStorage, type MfaStore, type TotpRecord } from "@nestjs/authentication";
import { DatabaseService } from "../database/database.service.js";

interface TotpRow {
  secret: string;
  confirmed: boolean;
  pending_secret: string | null;
  last_used_step: string | number | null;
}

@Injectable()
export class PostgresMfaStore implements MfaStore {
  constructor(private readonly database: DatabaseService, storage: AuthenticationStorage) {
    storage.registerSource({ mfa: this });
  }

  async getTotp(userId: string): Promise<TotpRecord | undefined> {
    const result = await this.database.query<TotpRow>(`
      SELECT secret, confirmed, pending_secret, last_used_step
      FROM user_mfa_authenticators WHERE user_id = $1
    `, [userId]);
    const row = result.rows[0];
    if (!row) return undefined;
    return {
      secret: row.secret,
      confirmed: row.confirmed,
      ...(row.pending_secret ? { pendingSecret: row.pending_secret } : {}),
      ...(row.last_used_step !== null ? { lastUsedStep: Number(row.last_used_step) } : {}),
    };
  }

  async saveTotp(userId: string, record: TotpRecord | null): Promise<void> {
    if (record === null) {
      await this.database.query("DELETE FROM user_mfa_authenticators WHERE user_id = $1", [userId]);
      return;
    }
    await this.database.query(`
      INSERT INTO user_mfa_authenticators (user_id, secret, confirmed, pending_secret, last_used_step)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (user_id) DO UPDATE SET
        secret = EXCLUDED.secret,
        confirmed = EXCLUDED.confirmed,
        pending_secret = EXCLUDED.pending_secret,
        last_used_step = GREATEST(user_mfa_authenticators.last_used_step, EXCLUDED.last_used_step),
        updated_at = now()
    `, [userId, record.secret, record.confirmed, record.pendingSecret ?? null, record.lastUsedStep ?? null]);
  }

  async claimTotpStep(userId: string, step: number): Promise<boolean> {
    const result = await this.database.query(`
      UPDATE user_mfa_authenticators
      SET last_used_step = $2, updated_at = now()
      WHERE user_id = $1 AND confirmed = true
        AND (last_used_step IS NULL OR last_used_step < $2)
    `, [userId, step]);
    return result.rowCount === 1;
  }

  async saveRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
    await this.database.transaction(async (client) => {
      await client.query("DELETE FROM user_mfa_recovery_codes WHERE user_id = $1", [userId]);
      if (hashes.length > 0) {
        await client.query(`
          INSERT INTO user_mfa_recovery_codes (user_id, code_hash)
          SELECT $1, code_hash FROM unnest($2::text[]) AS code_hash
        `, [userId, hashes]);
      }
    });
  }

  async consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
    const result = await this.database.query(`
      DELETE FROM user_mfa_recovery_codes WHERE user_id = $1 AND code_hash = $2
    `, [userId, hash]);
    return result.rowCount === 1;
  }

  async countRecoveryCodes(userId: string): Promise<number> {
    const result = await this.database.query<{ count: string | number }>(`
      SELECT count(*)::int AS count FROM user_mfa_recovery_codes WHERE user_id = $1
    `, [userId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  async recordMfaFailure(userId: string, windowMs: number, now: number): Promise<number> {
    return this.database.transaction(async (client) => {
      // Serialize each account's failed-attempt window so simultaneous guesses cannot undercount.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [userId]);
      const cutoff = new Date(now - windowMs);
      await client.query("DELETE FROM user_mfa_failures WHERE user_id = $1 AND attempted_at <= $2", [userId, cutoff]);
      await client.query("INSERT INTO user_mfa_failures (user_id, attempted_at) VALUES ($1, $2)", [userId, new Date(now)]);
      const result = await client.query<{ count: string | number }>(`
        SELECT count(*)::int AS count
        FROM user_mfa_failures WHERE user_id = $1 AND attempted_at > $2
      `, [userId, cutoff]);
      return Number(result.rows[0]?.count ?? 0);
    });
  }

  async countMfaFailures(userId: string, windowMs: number, now: number): Promise<number> {
    const result = await this.database.query<{ count: string | number }>(`
      SELECT count(*)::int AS count
      FROM user_mfa_failures WHERE user_id = $1 AND attempted_at > $2
    `, [userId, new Date(now - windowMs)]);
    return Number(result.rows[0]?.count ?? 0);
  }

  async clearMfaFailures(userId: string): Promise<void> {
    await this.database.query("DELETE FROM user_mfa_failures WHERE user_id = $1", [userId]);
  }
}
