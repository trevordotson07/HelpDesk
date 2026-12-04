import { BadRequestException } from "@nestjs/common";

export const STANDARD_ROLE_KEYS = ["requester", "agent", "admin"] as const;
export type StandardRoleKey = typeof STANDARD_ROLE_KEYS[number];

export interface CreateAccountInput {
  displayName: string;
  email: string;
  roles: string[];
}

export interface UpdateAccountInput extends CreateAccountInput {
  isActive: boolean;
}

function parseRoles(value: unknown, availableRoleKeys: readonly string[]): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    throw new BadRequestException("Choose at least one account role.");
  }
  const roles = [...new Set(value)];
  if (roles.length !== value.length || roles.some((role) => typeof role !== "string" || !availableRoleKeys.includes(role))) {
    throw new BadRequestException("Choose one or more available account roles.");
  }
  return roles;
}

function parseName(value: unknown): string {
  const displayName = typeof value === "string" ? value.trim() : "";
  if (!displayName || displayName.length > 100) {
    throw new BadRequestException("Name is required and must be 100 characters or fewer.");
  }
  return displayName;
}

function parseEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().normalize("NFC").toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("Enter a valid email address.");
  }
  return email;
}

export function parseCreateAccount(value: unknown, availableRoleKeys: readonly string[] = STANDARD_ROLE_KEYS): CreateAccountInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Enter the account details.");
  }
  const record = value as Record<string, unknown>;
  return {
    displayName: parseName(record.displayName),
    email: parseEmail(record.email),
    roles: parseRoles(record.roles, availableRoleKeys),
  };
}

export function parseUpdateAccount(value: unknown, availableRoleKeys: readonly string[] = STANDARD_ROLE_KEYS): UpdateAccountInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Enter the account details.");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.isActive !== "boolean") throw new BadRequestException("Choose whether this account is active.");
  return { ...parseCreateAccount(record, availableRoleKeys), isActive: record.isActive };
}

export function parseAccountId(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new BadRequestException("Choose a valid account.");
  }
  return value;
}
