import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { PasswordHasher } from "@nestjs/authentication";
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import type { AuthUser } from "./auth.types.js";
import type { CreateAccountInput, UpdateAccountInput } from "./admin-people.validation.js";
import { hasPermission, requiresElevatedRoleAssignment } from "./permissions.js";
import { DatabaseService } from "../database/database.service.js";

export interface ManagedAccount {
  id: string;
  displayName: string;
  email: string;
  roles: string[];
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

interface AccountRow {
  id: string;
  display_name: string;
  email: string;
  roles: string[];
  is_active: boolean;
  must_change_password: boolean;
  created_at: Date | string;
  last_login_at: Date | string | null;
}

@Injectable()
export class AdminPeopleService {
  constructor(private readonly database: DatabaseService, private readonly passwordHasher: PasswordHasher) {}

  async list(user: AuthUser): Promise<{ users: ManagedAccount[]; roleOptions: { key: string; name: string; permissions: string[]; isSystem: boolean; assignable: boolean }[] }> {
    this.requireAdministrator(user);
    const [accounts, roles] = await Promise.all([
      this.database.query<AccountRow>(`
        SELECT u.id, u.display_name, u.email, u.is_active, u.must_change_password, u.created_at, u.last_login_at,
          COALESCE(array_agg(r.key ORDER BY r.key) FILTER (WHERE r.key IS NOT NULL), '{}') AS roles
        FROM users u
        LEFT JOIN user_roles ur ON ur.user_id = u.id
        LEFT JOIN roles r ON r.id = ur.role_id
        GROUP BY u.id
        ORDER BY lower(u.display_name), lower(u.email)
      `),
      this.database.query<{ key: string; name: string; description: string | null; permissions: string[]; is_system: boolean }>(
        "SELECT key, name, description, permissions, is_system FROM roles ORDER BY is_system DESC, name",
      ),
    ]);
    return {
      users: accounts.rows.map(toManagedAccount),
      roleOptions: roles.rows.map((role) => this.toRoleOption(user, role)),
    };
  }

  async availableRoleKeys(user: AuthUser): Promise<string[]> {
    this.requireAdministrator(user);
    const result = await this.database.query<{ key: string }>("SELECT key FROM roles");
    return result.rows.map((role) => role.key);
  }

  async create(user: AuthUser, input: CreateAccountInput): Promise<{ account: ManagedAccount; temporaryPassword: string }> {
    this.requireAdministrator(user);
    const temporaryPassword = randomBytes(24).toString("base64url");
    const passwordHash = await this.passwordHasher.hash(temporaryPassword);

    try {
      const accountId = await this.database.transaction(async (client) => {
        await this.assertAssignableRoles(client, user, input.roles);
        const created = await client.query<{ id: string }>(`
          INSERT INTO users (email, display_name, password_hash, is_active, must_change_password, email_verified)
          VALUES ($1, $2, $3, true, true, true)
          RETURNING id
        `, [input.email, input.displayName, passwordHash]);
        const id = created.rows[0]?.id;
        if (!id) throw new ServiceUnavailableException("The account could not be created.");

        const roleResult = await client.query(`
          INSERT INTO user_roles (user_id, role_id)
          SELECT $1::uuid, id FROM roles WHERE key = ANY($2::text[])
        `, [id, input.roles]);
        if (roleResult.rowCount !== input.roles.length) {
          throw new ServiceUnavailableException("One or more standard roles are missing from the database.");
        }
        if (await rolesHavePermission(client, input.roles, "tickets.view_team")) await ensureDefaultTeamMembership(client, id);
        return id;
      });
      const account = await this.getAccount(accountId);
      return { account, temporaryPassword };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("An account with this email address already exists.");
      throw error;
    }
  }

  async update(actor: AuthUser, accountId: string, input: UpdateAccountInput): Promise<ManagedAccount> {
    this.requireAdministrator(actor);
    if (accountId === actor.id && !input.isActive) {
      throw new BadRequestException("Ask another organization admin to deactivate your account.");
    }

    await this.database.transaction(async (client) => {
      await client.query("SELECT id FROM organizations WHERE id = 1 FOR UPDATE");
      const accountResult = await client.query<{ id: string; is_active: boolean }>(
        "SELECT id, is_active FROM users WHERE id = $1 FOR UPDATE",
        [accountId],
      );
      const account = accountResult.rows[0];
      if (!account) throw new NotFoundException("This account no longer exists.");

      const existingRolesResult = await client.query<{ key: string }>(`
        SELECT roles.key FROM user_roles
        JOIN roles ON roles.id = user_roles.role_id
        WHERE user_roles.user_id = $1
      `, [accountId]);
      await this.assertAssignableRoles(client, actor, input.roles, existingRolesResult.rows.map((role) => role.key));
      const hadAdminRole = existingRolesResult.rows.some((role) => role.key === "admin");
      const removesActiveAdmin = account.is_active && hadAdminRole && (!input.isActive || !input.roles.includes("admin"));
      if (removesActiveAdmin) {
        const activeAdmins = await client.query<{ count: number }>(`
          SELECT count(DISTINCT users.id)::int AS count
          FROM users
          JOIN user_roles ON user_roles.user_id = users.id
          JOIN roles ON roles.id = user_roles.role_id AND roles.key = 'admin'
          WHERE users.is_active = true
        `);
        if ((activeAdmins.rows[0]?.count ?? 0) <= 1) {
          throw new ConflictException("Keep at least one active organization admin.");
        }
      }

      await client.query("UPDATE users SET is_active = $2, updated_at = now() WHERE id = $1", [accountId, input.isActive]);
      await client.query("DELETE FROM user_roles WHERE user_id = $1", [accountId]);
      const roleResult = await client.query(`
        INSERT INTO user_roles (user_id, role_id)
        SELECT $1::uuid, id FROM roles WHERE key = ANY($2::text[])
      `, [accountId, input.roles]);
      if (roleResult.rowCount !== input.roles.length) {
        throw new ServiceUnavailableException("One or more standard roles are missing from the database.");
      }
      if (await rolesHavePermission(client, input.roles, "tickets.view_team")) await ensureDefaultTeamMembership(client, accountId);
    });
    return this.getAccount(accountId);
  }

  requireAdministrator(user: AuthUser): void {
    if (!hasPermission(user, "admin.people")) throw new ForbiddenException("You do not have permission to manage accounts.");
  }

  async assertAssignableRolesForInvitation(client: PoolClient, actor: AuthUser, roleKeys: string[]): Promise<void> {
    this.requireAdministrator(actor);
    await this.assertAssignableRoles(client, actor, roleKeys);
  }

  private async assertAssignableRoles(client: PoolClient, actor: AuthUser, roleKeys: string[], previousRoleKeys: string[] = []): Promise<void> {
    const result = await client.query<{ key: string; permissions: unknown }>(
      "SELECT key, permissions FROM roles WHERE key = ANY($1::text[]) OR key = ANY($2::text[]) FOR SHARE",
      [roleKeys, previousRoleKeys],
    );
    const selectedRoles = result.rows.filter((role) => roleKeys.includes(role.key));
    if (selectedRoles.length !== roleKeys.length) throw new ServiceUnavailableException("One or more selected roles are unavailable.");
    const selectedPermissions = selectedRoles.flatMap((role) => Array.isArray(role.permissions) ? role.permissions : []);
    if (!selectedPermissions.some((permission) => ["tickets.view_own", "tickets.view_team", "tickets.view_all"].includes(permission))) {
      throw new BadRequestException("Assign at least one role with a ticket visibility scope.");
    }
    const addedElevated = selectedRoles.some((role) => !previousRoleKeys.includes(role.key)
      && requiresElevatedRoleAssignment(Array.isArray(role.permissions) ? role.permissions : []));
    const removedElevated = result.rows.some((role) => previousRoleKeys.includes(role.key)
      && !roleKeys.includes(role.key)
      && requiresElevatedRoleAssignment(Array.isArray(role.permissions) ? role.permissions : []));
    if ((addedElevated || removedElevated) && !hasPermission(actor, "admin.roles")) {
      throw new ForbiddenException("You need role management permission to assign administrative access.");
    }
  }

  private toRoleOption(user: AuthUser, role: { key: string; name: string; description: string | null; permissions: string[]; is_system: boolean }) {
    const permissions = Array.isArray(role.permissions) ? role.permissions : [];
    return {
      key: role.key,
      name: role.name,
      description: role.description ?? "",
      permissions,
      isSystem: role.is_system,
      assignable: hasPermission(user, "admin.roles") || !requiresElevatedRoleAssignment(permissions),
    };
  }

  private async getAccount(accountId: string): Promise<ManagedAccount> {
    const result = await this.database.query<AccountRow>(`
      SELECT u.id, u.display_name, u.email, u.is_active, u.must_change_password, u.created_at, u.last_login_at,
        COALESCE(array_agg(r.key ORDER BY r.key) FILTER (WHERE r.key IS NOT NULL), '{}') AS roles
      FROM users u
      LEFT JOIN user_roles ur ON ur.user_id = u.id
      LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.id = $1
      GROUP BY u.id
      LIMIT 1
    `, [accountId]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException("The account could not be loaded after saving.");
    return toManagedAccount(row);
  }
}

function toManagedAccount(row: AccountRow): ManagedAccount {
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    roles: row.roles,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    createdAt: new Date(typeof row.created_at === "string" ? row.created_at : row.created_at.getTime()).toISOString(),
    lastLoginAt: row.last_login_at
      ? new Date(typeof row.last_login_at === "string" ? row.last_login_at : row.last_login_at.getTime()).toISOString()
      : null,
  };
}

async function ensureDefaultTeamMembership(client: PoolClient, userId: string): Promise<void> {
  const team = await client.query<{ id: string }>("SELECT id FROM teams WHERE is_default = true");
  const teamId = team.rows[0]?.id;
  if (!teamId) throw new ServiceUnavailableException("The shared default team is missing from the database.");
  await client.query("INSERT INTO team_memberships (user_id, team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [userId, teamId]);
}

async function rolesHavePermission(client: PoolClient, roleKeys: string[], permission: string): Promise<boolean> {
  const result = await client.query<{ has_permission: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM roles role
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(role.permissions) = 'array' THEN role.permissions ELSE '[]'::jsonb END
      ) permission(value)
      WHERE role.key = ANY($1::text[]) AND permission.value = $2
    ) AS has_permission
  `, [roleKeys, permission]);
  return result.rows[0]?.has_permission === true;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code: unknown }).code === "23505");
}
