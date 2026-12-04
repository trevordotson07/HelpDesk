import { BadRequestException } from "@nestjs/common";

export interface CreateTeamInput {
  name: string;
  description: string;
}

export interface UpdateTeamInput extends CreateTeamInput {
  isActive: boolean;
  isDefault: boolean;
  agentIds: string[];
}

function parseName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > 80) throw new BadRequestException("Team name is required and must be 80 characters or fewer.");
  return name;
}

function parseDescription(value: unknown): string {
  const description = typeof value === "string" ? value.trim() : "";
  if (description.length > 240) throw new BadRequestException("Description must be 240 characters or fewer.");
  return description;
}

export function parseCreateTeam(value: unknown): CreateTeamInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("Enter the team details.");
  const record = value as Record<string, unknown>;
  return { name: parseName(record.name), description: parseDescription(record.description ?? "") };
}

export function parseUpdateTeam(value: unknown): UpdateTeamInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("Enter the team details.");
  const record = value as Record<string, unknown>;
  if (typeof record.isActive !== "boolean" || typeof record.isDefault !== "boolean") {
    throw new BadRequestException("Choose whether the team is active and is the default team.");
  }
  if (!Array.isArray(record.agentIds) || record.agentIds.length > 500) {
    throw new BadRequestException("Choose valid team members.");
  }
  const agentIds = [...new Set(record.agentIds)];
  if (agentIds.length !== record.agentIds.length || agentIds.some((id) => typeof id !== "string" || !isUuid(id))) {
    throw new BadRequestException("Choose valid team members.");
  }
  if (record.isDefault && !record.isActive) throw new BadRequestException("The default team must remain active.");
  return {
    name: parseName(record.name),
    description: parseDescription(record.description ?? ""),
    isActive: record.isActive,
    isDefault: record.isDefault,
    agentIds: agentIds as string[],
  };
}

export function parseTeamId(value: string): string {
  if (!isUuid(value)) throw new BadRequestException("Choose a valid team.");
  return value;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
