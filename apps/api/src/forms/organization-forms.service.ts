import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { parseFieldDefinitions, parseTicketFieldValues } from "./forms.validation.js";
import type { AdminTicketForms, CreateTicketFormCategory, TicketFormCategory, TicketFormFieldDefinition, TicketFormTeam, UpdateTicketFormCategory } from "./forms.types.js";

interface CategoryRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  default_team_id: string;
  team_key: string;
  team_name: string;
  team_is_active: boolean;
  is_active: boolean;
  sort_order: number;
  form_definition: unknown;
}

@Injectable()
export class OrganizationFormsService {
  constructor(private readonly database: DatabaseService) {}

  async list(): Promise<TicketFormCategory[]> {
    const result = await this.database.query<CategoryRow>(`
      SELECT category.id, category.key, category.name, category.description,
        category.default_team_id, category.is_active, category.sort_order,
        category.form_definition, team.key AS team_key, team.name AS team_name,
        team.is_active AS team_is_active
      FROM ticket_categories category
      JOIN teams team ON team.id = category.default_team_id
      ORDER BY category.sort_order, category.name
    `);
    return result.rows.map((row) => this.toCategory(row));
  }

  async listForAdmin(): Promise<AdminTicketForms> {
    const [categories, teams] = await Promise.all([
      this.list(),
      this.database.query<TicketFormTeam>(`
        SELECT id, key, name
        FROM teams
        WHERE is_active = true
        ORDER BY name
      `),
    ]);
    return { categories, teams: teams.rows };
  }

  async validateTicketFields(categoryKey: string, value: unknown): Promise<Record<string, string | number>> {
    const result = await this.database.query<{ form_definition: unknown }>(`
      SELECT form_definition
      FROM ticket_categories
      WHERE key = $1 AND is_active = true
    `, [categoryKey]);
    const category = result.rows[0];
    if (!category) throw new BadRequestException("That ticket category is unavailable.");
    const fields = parseFieldDefinitions(category.form_definition ?? []);
    return parseTicketFieldValues(fields, value);
  }

  async updateCategory(key: string, input: UpdateTicketFormCategory): Promise<TicketFormCategory> {
    await this.requireActiveTeam(input.defaultTeamId);
    const current = await this.database.query<{ id: string; is_active: boolean }>(
      "SELECT id, is_active FROM ticket_categories WHERE key = $1",
      [key],
    );
    if (!current.rows[0]) throw new NotFoundException("That category no longer exists.");
    if (current.rows[0].is_active && !input.isActive) {
      const remaining = await this.database.query<{ remaining: string | number }>(`
        SELECT count(*)::int AS remaining
        FROM ticket_categories
        WHERE is_active = true AND key <> $1
      `, [key]);
      if (Number(remaining.rows[0]?.remaining ?? 0) === 0) {
        throw new BadRequestException("At least one ticket category must remain active.");
      }
    }

    const result = await this.database.query<CategoryRow>(`
      UPDATE ticket_categories AS category
      SET name = $2,
          description = $3,
          default_team_id = team.id,
          is_active = $5,
          sort_order = $6,
          form_definition = $7::jsonb,
          updated_at = now()
      FROM teams AS team
      WHERE category.key = $1 AND team.id = $4 AND team.is_active = true
      RETURNING category.id, category.key, category.name, category.description,
        category.default_team_id, category.is_active, category.sort_order, category.form_definition,
        team.key AS team_key, team.name AS team_name, team.is_active AS team_is_active
    `, [key, input.name, input.description || null, input.defaultTeamId, input.isActive, input.sortOrder, JSON.stringify(input.fields)]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException("That category could not be saved.");
    return this.toCategory(row);
  }

  async createCategory(input: CreateTicketFormCategory): Promise<TicketFormCategory> {
    await this.requireActiveTeam(input.defaultTeamId);
    const key = categoryKeyFromName(input.name);
    try {
      await this.database.query(`
        INSERT INTO ticket_categories (key, name, description, default_team_id, form_definition, sort_order)
        VALUES (
          $1, $2, $3, $4, '[]'::jsonb,
          COALESCE((SELECT max(sort_order) + 10 FROM ticket_categories), 10)
        )
      `, [key, input.name, input.description || null, input.defaultTeamId]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A category with that name already exists. Choose a different name.");
      throw error;
    }
    const created = (await this.list()).find((category) => category.key === key);
    if (!created) throw new NotFoundException("The category was created but could not be loaded.");
    return created;
  }

  requireAdministrator(user: AuthUser): void {
    if (!hasPermission(user, "admin.forms")) throw new ForbiddenException("You do not have permission to change ticket forms and categories.");
  }

  private async requireActiveTeam(teamId: string): Promise<void> {
    const result = await this.database.query("SELECT id FROM teams WHERE id = $1 AND is_active = true", [teamId]);
    if (!result.rows[0]) throw new BadRequestException("Choose an active team for this category.");
  }

  private toCategory(row: CategoryRow): TicketFormCategory {
    return {
      id: row.id,
      key: row.key,
      name: row.name,
      description: row.description ?? "",
      defaultTeamId: row.default_team_id,
      teamKey: row.team_key,
      teamName: row.team_name,
      teamIsActive: row.team_is_active,
      isActive: row.is_active,
      sortOrder: row.sort_order,
      fields: parseFieldDefinitions(row.form_definition ?? []),
    };
  }
}

function categoryKeyFromName(name: string): string {
  const key = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/g, "");
  if (!/^[a-z0-9_]{1,40}$/.test(key)) throw new BadRequestException("Use a category name that includes letters or numbers.");
  return key;
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return (error as { code?: unknown }).code === "23505";
}
