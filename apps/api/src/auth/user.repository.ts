import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser, ThemePreference } from "./auth.types.js";

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  avatar_data: string | null;
  roles: string[];
  permissions: string[];
  team_ids: string[];
  theme_preference: ThemePreference;
  must_change_password: boolean;
  is_active: boolean;
  password_hash: string | null;
}

@Injectable()
export class UserRepository {
  constructor(private readonly database: DatabaseService) {}

  async findCredentials(email: string): Promise<{ user: AuthUser | null; passwordHash: string | null } | null> {
    const result = await this.database.query<UserRow>(`
      SELECT
        u.id,
        u.email,
        u.display_name,
        u.avatar_data,
        u.is_active,
        u.password_hash,
        u.theme_preference,
        u.must_change_password,
        COALESCE(array_agg(DISTINCT r.key) FILTER (WHERE r.key IS NOT NULL), '{}') AS roles,
        COALESCE(array_agg(DISTINCT role_permission.value) FILTER (WHERE role_permission.value IS NOT NULL), '{}') AS permissions,
        COALESCE(array_agg(DISTINCT tm.team_id::text) FILTER (WHERE tm.team_id IS NOT NULL), '{}') AS team_ids
      FROM users u
      LEFT JOIN user_roles ur ON ur.user_id = u.id
      LEFT JOIN roles r ON r.id = ur.role_id
      LEFT JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(r.permissions) = 'array' THEN r.permissions ELSE '[]'::jsonb END
      ) role_permission(value) ON true
      LEFT JOIN team_memberships tm ON tm.user_id = u.id
      WHERE lower(u.email) = lower($1)
      GROUP BY u.id
      LIMIT 1
    `, [email]);
    const row = result.rows[0];
    if (!row) return null;

    return { user: row.is_active ? this.toUser(row) : null, passwordHash: row.password_hash };
  }

  async findActiveById(id: string): Promise<AuthUser | null> {
    const result = await this.database.query<UserRow>(`
      SELECT
        u.id,
        u.email,
        u.display_name,
        u.avatar_data,
        u.is_active,
        NULL::text AS password_hash,
        u.theme_preference,
        u.must_change_password,
        COALESCE(array_agg(DISTINCT r.key) FILTER (WHERE r.key IS NOT NULL), '{}') AS roles,
        COALESCE(array_agg(DISTINCT role_permission.value) FILTER (WHERE role_permission.value IS NOT NULL), '{}') AS permissions,
        COALESCE(array_agg(DISTINCT tm.team_id::text) FILTER (WHERE tm.team_id IS NOT NULL), '{}') AS team_ids
      FROM users u
      LEFT JOIN user_roles ur ON ur.user_id = u.id
      LEFT JOIN roles r ON r.id = ur.role_id
      LEFT JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(r.permissions) = 'array' THEN r.permissions ELSE '[]'::jsonb END
      ) role_permission(value) ON true
      LEFT JOIN team_memberships tm ON tm.user_id = u.id
      WHERE u.id = $1 AND u.is_active = true
      GROUP BY u.id
      LIMIT 1
    `, [id]);
    const row = result.rows[0];
    return row ? this.toUser(row) : null;
  }

  async markSignedIn(id: string): Promise<void> {
    await this.database.query("UPDATE users SET last_login_at = now() WHERE id = $1", [id]);
  }

  async updateThemePreference(id: string, preference: ThemePreference): Promise<void> {
    await this.database.query("UPDATE users SET theme_preference = $2, updated_at = now() WHERE id = $1", [id, preference]);
  }

  async updateProfile(id: string, displayName: string, avatarDataUrl: string | null): Promise<AuthUser | null> {
    const result = await this.database.query(`
      UPDATE users SET display_name = $2, avatar_data = $3, updated_at = now()
      WHERE id = $1 AND is_active = true
    `, [id, displayName, avatarDataUrl]);
    if (result.rowCount !== 1) return null;
    return this.findActiveById(id);
  }

  async findPasswordHashById(id: string): Promise<string | null> {
    const result = await this.database.query<{ password_hash: string | null }>(
      "SELECT password_hash FROM users WHERE id = $1 AND is_active = true",
      [id],
    );
    return result.rows[0]?.password_hash ?? null;
  }

  async updatePasswordAndInvalidateSessions(id: string, passwordHash: string): Promise<void> {
    await this.database.transaction(async (client) => {
      const updated = await client.query(
        "UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now() WHERE id = $1 AND is_active = true",
        [id, passwordHash],
      );
      if (updated.rowCount !== 1) return;
      await client.query("DELETE FROM user_sessions WHERE user_id = $1", [id]);
    });
  }

  async setPasswordIfMissingAndInvalidateSessions(id: string, passwordHash: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const updated = await client.query(`
        UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now()
        WHERE id = $1 AND is_active = true AND password_hash IS NULL
      `, [id, passwordHash]);
      if (updated.rowCount !== 1) return false;
      await client.query("DELETE FROM user_sessions WHERE user_id = $1", [id]);
      return true;
    });
  }

  private toUser(row: UserRow): AuthUser {
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      avatarDataUrl: row.avatar_data,
      roles: row.roles,
      permissions: row.permissions,
      teamIds: row.team_ids,
      themePreference: row.theme_preference,
      mustChangePassword: row.must_change_password,
    };
  }
}
