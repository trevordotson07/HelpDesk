import { Injectable } from "@nestjs/common";
import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from "@nestjs/authentication";
import { DatabaseService } from "../database/database.service.js";

interface SessionRow {
  id: string;
  user_id: string;
  created_at: Date;
  expires_at: Date;
  last_active_at: Date;
  mfa: "pending" | "verified" | null;
  metadata: Record<string, unknown> | null;
}

@Injectable()
export class PostgresSessionStore implements SessionStore {
  constructor(database: DatabaseService, storage: AuthenticationStorage) {
    this.database = database;
    storage.registerSource({ sessions: this });
  }

  private readonly database: DatabaseService;

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const result = await this.database.query<SessionRow>(`
      SELECT id, user_id, created_at, expires_at, last_active_at, mfa, metadata
      FROM user_sessions
      WHERE id = $1
    `, [id]);
    const row = result.rows[0];
    return row ? this.fromRow(row) : undefined;
  }

  async createSession(record: SessionRecord): Promise<void> {
    await this.database.query("DELETE FROM user_sessions WHERE expires_at <= $1", [record.createdAt]);
    await this.database.query(`
      INSERT INTO user_sessions (id, user_id, created_at, expires_at, last_active_at, mfa, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, [record.id, record.userId, record.createdAt, record.expiresAt, record.lastActiveAt, record.mfa ?? null, record.metadata ?? null]);
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    await this.database.query(`
      UPDATE user_sessions
      SET last_active_at = $2
      WHERE id = $1 AND last_active_at < $2
    `, [id, lastActiveAt]);
  }

  async deleteSession(id: string): Promise<boolean> {
    const result = await this.database.query("DELETE FROM user_sessions WHERE id = $1", [id]);
    return result.rowCount === 1;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const result = await this.database.query<SessionRow>(`
      SELECT id, user_id, created_at, expires_at, last_active_at, mfa, metadata
      FROM user_sessions
      WHERE user_id = $1
    `, [userId]);
    return result.rows.map((row) => this.fromRow(row));
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.database.query("DELETE FROM user_sessions WHERE user_id = $1", [userId]);
  }

  private fromRow(row: SessionRow): SessionRecord {
    return {
      id: row.id,
      userId: row.user_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      lastActiveAt: row.last_active_at,
      ...(row.mfa ? { mfa: row.mfa } : {}),
      ...(row.metadata ? { metadata: row.metadata } : {}),
    };
  }
}
