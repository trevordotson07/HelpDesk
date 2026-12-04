import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser } from "./auth.types.js";
import { hasPermission, PERMISSION_CATALOG, type PermissionKey } from "./permissions.js";
import type { RoleInput } from "./admin-roles.validation.js";

interface RoleRow {
  key: string;
  name: string;
  description: string | null;
  permissions: unknown;
  is_system: boolean;
  account_count?: number;
}

export interface ManagedRole {
  key: string;
  name: string;
  description: string;
  permissions: PermissionKey[];
  isSystem: boolean;
  accountCount: number;
}

@Injectable()
export class AdminRolesService {
  constructor(private readonly database: DatabaseService) {}

  async list(user: AuthUser): Promise<{ roles: ManagedRole[]; permissionCatalog: typeof PERMISSION_CATALOG }> {
    this.requireRoleManager(user);
    const result = await this.database.query<RoleRow>(`
      SELECT role.key, role.name, role.description, role.permissions, role.is_system,
        count(user_roles.user_id)::int AS account_count
      FROM roles role
      LEFT JOIN user_roles ON user_roles.role_id = role.id
      GROUP BY role.id
      ORDER BY role.is_system DESC, role.name
    `);
    return { roles: result.rows.map(toManagedRole), permissionCatalog: PERMISSION_CATALOG };
  }

  async create(user: AuthUser, input: RoleInput): Promise<ManagedRole> {
    this.requireRoleManager(user);
    const key = roleKeyFromName(input.name);
    try {
      const result = await this.database.query<RoleRow>(`
        INSERT INTO roles (key, name, description, permissions, is_system)
        VALUES ($1, $2, $3, $4::jsonb, false)
        RETURNING key, name, description, permissions, is_system
      `, [key, input.name, input.description || null, JSON.stringify(input.permissions)]);
      const row = result.rows[0];
      if (!row) throw new NotFoundException("The role could not be created.");
      return toManagedRole(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A role with that name already exists. Choose a different name.");
      throw error;
    }
  }

  async update(user: AuthUser, key: string, input: RoleInput): Promise<ManagedRole> {
    this.requireRoleManager(user);
    return this.database.transaction(async (client) => {
      const currentResult = await client.query<RoleRow>("SELECT key, name, description, permissions, is_system FROM roles WHERE key = $1 FOR UPDATE", [key]);
      const current = currentResult.rows[0];
      if (!current) throw new NotFoundException("That role no longer exists.");
      if (current.is_system) throw new ForbiddenException("Standard roles cannot be changed.");
      const updated = await client.query<RoleRow>(`
        UPDATE roles
        SET name = $2, description = $3, permissions = $4::jsonb, updated_at = now()
        WHERE key = $1
        RETURNING key, name, description, permissions, is_system
      `, [key, input.name, input.description || null, JSON.stringify(input.permissions)]);
      const row = updated.rows[0];
      if (!row) throw new NotFoundException("That role could not be saved.");

      const previousPermissions = Array.isArray(current.permissions) ? current.permissions : [];
      if (!previousPermissions.includes("tickets.view_team") && input.permissions.includes("tickets.view_team")) {
        const defaultTeam = await client.query<{ id: string }>("SELECT id FROM teams WHERE is_default = true");
        const teamId = defaultTeam.rows[0]?.id;
        if (!teamId) throw new ServiceUnavailableException("The shared default team is missing from the database.");
        await client.query(`
          INSERT INTO team_memberships (user_id, team_id)
          SELECT user_roles.user_id, $2
          FROM user_roles
          WHERE user_roles.role_id = (SELECT id FROM roles WHERE key = $1)
          ON CONFLICT DO NOTHING
        `, [key, teamId]);
      }
      return toManagedRole(row);
    });
  }

  requireRoleManager(user: AuthUser): void {
    if (!hasPermission(user, "admin.roles")) {
      throw new ForbiddenException("You do not have permission to manage roles.");
    }
  }
}

function toManagedRole(row: RoleRow): ManagedRole {
  const permissions = Array.isArray(row.permissions)
    ? row.permissions.filter((permission): permission is PermissionKey => typeof permission === "string")
    : [];
  return {
    key: row.key,
    name: row.name,
    description: row.description ?? "",
    permissions,
    isSystem: row.is_system,
    accountCount: Number(row.account_count ?? 0),
  };
}

function roleKeyFromName(name: string): string {
  const key = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/g, "");
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(key)) {
    throw new ConflictException("Role names must contain a letter and produce a key of at least two characters.");
  }
  return key;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code: unknown }).code === "23505");
}
