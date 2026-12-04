import { BadRequestException } from "@nestjs/common";
import { PERMISSION_CATALOG, type PermissionKey } from "./permissions.js";

const allowedPermissions = new Set<string>(PERMISSION_CATALOG.map(({ key }) => key));

export interface RoleInput {
  name: string;
  description: string;
  permissions: PermissionKey[];
}

function parseRoleInput(value: unknown): RoleInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Enter the role details.");
  }
  const record = value as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const description = typeof record.description === "string" ? record.description.trim() : "";
  if (!name || name.length > 80) throw new BadRequestException("Role name is required and must be 80 characters or fewer.");
  if (description.length > 240) throw new BadRequestException("Description must be 240 characters or fewer.");
  if (!Array.isArray(record.permissions) || record.permissions.length === 0 || record.permissions.length > allowedPermissions.size) {
    throw new BadRequestException("Choose at least one permission for this role.");
  }
  const permissions = [...new Set(record.permissions)];
  if (permissions.length !== record.permissions.length || permissions.some((permission) => typeof permission !== "string" || !allowedPermissions.has(permission))) {
    throw new BadRequestException("Choose permissions from the available list.");
  }
  if (!permissions.some((permission) => ["tickets.view_own", "tickets.view_team", "tickets.view_all"].includes(String(permission)))) {
    throw new BadRequestException("Give this role at least one ticket visibility scope.");
  }
  return { name, description, permissions: permissions as PermissionKey[] };
}

export function parseCreateRole(value: unknown): RoleInput {
  return parseRoleInput(value);
}

export function parseUpdateRole(value: unknown): RoleInput {
  return parseRoleInput(value);
}

export function parseRoleKey(value: string): string {
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(value)) throw new BadRequestException("Choose a valid role.");
  return value;
}
