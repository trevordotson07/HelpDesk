import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import type { CreateTeamInput, UpdateTeamInput } from "./teams.validation.js";

interface TeamRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_default: boolean;
  is_active: boolean;
}

interface AgentRow {
  id: string;
  display_name: string;
  email: string;
  team_ids: string[];
}

@Injectable()
export class TeamsService {
  constructor(private readonly database: DatabaseService) {}

  async list(user: AuthUser) {
    this.requireTeamManager(user);
    const [teams, agents] = await Promise.all([
      this.database.query<TeamRow>(`
        SELECT id, key, name, description, is_default, is_active
        FROM teams
        ORDER BY is_default DESC, is_active DESC, lower(name), id
      `),
      this.database.query<AgentRow>(`
        SELECT account.id, account.display_name, account.email,
          COALESCE(array_agg(DISTINCT membership.team_id::text) FILTER (WHERE membership.team_id IS NOT NULL), '{}') AS team_ids
        FROM users account
        LEFT JOIN team_memberships membership ON membership.user_id = account.id
        WHERE account.is_active = true
          AND EXISTS (
            SELECT 1
            FROM user_roles
            JOIN roles ON roles.id = user_roles.role_id
            WHERE user_roles.user_id = account.id
              AND roles.permissions @> '["tickets.view_team"]'::jsonb
          )
        GROUP BY account.id
        ORDER BY lower(account.display_name), lower(account.email)
      `),
    ]);
    return {
      teams: teams.rows.map(toManagedTeam),
      agents: agents.rows.map((row) => ({
        id: row.id,
        displayName: row.display_name,
        email: row.email,
        teamIds: row.team_ids,
      })),
    };
  }

  async create(user: AuthUser, input: CreateTeamInput) {
    this.requireTeamManager(user);
    const key = teamKeyFromName(input.name);
    try {
      await this.database.query(`
        INSERT INTO teams (key, name, description)
        VALUES ($1, $2, $3)
      `, [key, input.name, input.description || null]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A team with that name already exists. Choose a different name.");
      throw error;
    }
    return this.list(user);
  }

  async update(user: AuthUser, teamId: string, input: UpdateTeamInput) {
    this.requireTeamManager(user);
    try {
      await this.database.transaction(async (client) => {
      // Serialize default-team changes so the organization always has one clear default.
      const organization = await client.query("SELECT id FROM organizations WHERE id = 1 FOR UPDATE");
      if (!organization.rows[0]) throw new ServiceUnavailableException("The organization record is missing from the database.");

      const currentResult = await client.query<TeamRow>(`
        SELECT id, key, name, description, is_default, is_active
        FROM teams WHERE id = $1 FOR UPDATE
      `, [teamId]);
      const current = currentResult.rows[0];
      if (!current) throw new NotFoundException("That team no longer exists.");
      const duplicateName = await client.query<{ id: string }>(
        "SELECT id FROM teams WHERE id <> $1 AND lower(name) = lower($2) LIMIT 1",
        [teamId, input.name],
      );
      if (duplicateName.rows[0]) throw new ConflictException("A team with that name already exists. Choose a different name.");
      if (current.is_default && !input.isActive) throw new BadRequestException("Choose another default team before deactivating this team.");
      if (current.is_default && !input.isDefault) throw new BadRequestException("The organization must keep one default team.");

      if (current.is_active && !input.isActive) {
        const routedCategories = await client.query<{ count: number }>(`
          SELECT count(*)::int AS count
          FROM ticket_categories
          WHERE default_team_id = $1 AND is_active = true
        `, [teamId]);
        if ((routedCategories.rows[0]?.count ?? 0) > 0) {
          throw new ConflictException("Change active category routing before deactivating this team.");
        }
      }

      const eligibleAgents = await findEligibleAgents(client, input.agentIds);
      if (eligibleAgents.length !== input.agentIds.length) {
        throw new BadRequestException("Only active accounts with team ticket access can be assigned to a team.");
      }

      if (input.isDefault) {
        await client.query("UPDATE teams SET is_default = false WHERE is_default = true AND id <> $1", [teamId]);
      }
      await client.query(`
        UPDATE teams
        SET name = $2, description = $3, is_active = $4,
            is_default = $5, updated_at = now()
        WHERE id = $1
      `, [teamId, input.name, input.description || null, input.isActive, input.isDefault]);

      await client.query("DELETE FROM team_memberships WHERE team_id = $1 AND NOT (user_id = ANY($2::uuid[]))", [teamId, input.agentIds]);
      if (input.agentIds.length > 0) {
        await client.query(`
          INSERT INTO team_memberships (user_id, team_id)
          SELECT requested.id, $1
          FROM unnest($2::uuid[]) AS requested(id)
          ON CONFLICT DO NOTHING
        `, [teamId, input.agentIds]);
      }
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A team with that name already exists. Choose a different name.");
      throw error;
    }
    return this.list(user);
  }

  private requireTeamManager(user: AuthUser): void {
    if (!hasPermission(user, "admin.teams")) {
      throw new ForbiddenException("You do not have permission to manage teams and routing.");
    }
  }
}

async function findEligibleAgents(client: PoolClient, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const result = await client.query<{ id: string }>(`
    SELECT account.id
    FROM users account
    WHERE account.id = ANY($1::uuid[]) AND account.is_active = true
      AND EXISTS (
        SELECT 1 FROM user_roles
        JOIN roles ON roles.id = user_roles.role_id
        WHERE user_roles.user_id = account.id
          AND roles.permissions @> '["tickets.view_team"]'::jsonb
      )
    FOR UPDATE OF account
  `, [ids]);
  return result.rows.map((row) => row.id);
}

function toManagedTeam(row: TeamRow) {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description ?? "",
    isDefault: row.is_default,
    isActive: row.is_active,
  };
}

function teamKeyFromName(name: string): string {
  const key = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/g, "");
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(key)) {
    throw new BadRequestException("Team names must contain letters or numbers and produce a key of at least two characters.");
  }
  return key;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code: unknown }).code === "23505");
}
