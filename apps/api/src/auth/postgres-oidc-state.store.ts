import { Injectable } from "@nestjs/common";
import { AuthenticationStorage, type OidcStateStore, type OidcTransaction } from "@nestjs/authentication";
import { DatabaseService } from "../database/database.service.js";

interface OidcStateRow {
  state: string;
  provider: string;
  nonce: string | null;
  code_verifier: string;
  redirect_to: string | null;
  created_at: Date;
  expires_at: Date;
  link_user_id: string | null;
  link_session_id: string | null;
}

@Injectable()
export class PostgresOidcStateStore implements OidcStateStore {
  constructor(database: DatabaseService, storage: AuthenticationStorage) {
    this.database = database;
    storage.registerSource({ oidcStates: this });
  }

  private readonly database: DatabaseService;

  async saveOidcState(transaction: OidcTransaction): Promise<void> {
    await this.database.transaction(async (client) => {
      await client.query("DELETE FROM oidc_transactions WHERE expires_at <= $1", [transaction.createdAt]);
      await client.query(`
        INSERT INTO oidc_transactions
          (state, provider, nonce, code_verifier, redirect_to, created_at, expires_at, link_user_id, link_session_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `, [
        transaction.state,
        transaction.provider,
        transaction.nonce ?? null,
        transaction.codeVerifier,
        transaction.redirectTo ?? null,
        transaction.createdAt,
        transaction.expiresAt,
        transaction.link?.userId ?? null,
        transaction.link?.sessionId ?? null,
      ]);
      await client.query(`
        DELETE FROM oidc_transactions
        WHERE state IN (
          SELECT state FROM oidc_transactions
          ORDER BY created_at DESC
          OFFSET 5000
        )
      `);
    });
  }

  async consumeOidcState(state: string): Promise<OidcTransaction | undefined> {
    const result = await this.database.query<OidcStateRow>(`
      DELETE FROM oidc_transactions
      WHERE state = $1
      RETURNING state, provider, nonce, code_verifier, redirect_to, created_at, expires_at, link_user_id, link_session_id
    `, [state]);
    const row = result.rows[0];
    if (!row) return undefined;
    return {
      state: row.state,
      provider: row.provider,
      ...(row.nonce ? { nonce: row.nonce } : {}),
      codeVerifier: row.code_verifier,
      ...(row.redirect_to ? { redirectTo: row.redirect_to } : {}),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      ...(row.link_user_id && row.link_session_id
        ? { link: { userId: row.link_user_id, sessionId: row.link_session_id } }
        : {}),
    };
  }
}
