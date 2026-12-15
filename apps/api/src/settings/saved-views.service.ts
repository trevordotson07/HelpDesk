import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";
import { DEFAULT_SAVED_VIEWS, parseSavedViews, type SavedViewInput } from "./saved-views.validation.js";

@Injectable()
export class SavedViewsService {
  constructor(private readonly database: DatabaseService) {}

  async listTeams(user: AuthUser): Promise<{ teams: Array<{ id: string; name: string }> }> {
    if (!hasPermission(user, "tickets.view_team") && !hasPermission(user, "tickets.view_all")) {
      throw new ForbiddenException("You cannot view ticket teams.");
    }
    const result = await this.database.query<{ id: string; name: string }>(`
      SELECT id, name FROM teams WHERE is_active = true AND ($1::boolean OR id = ANY($2::uuid[]))
      ORDER BY lower(name), id
    `, [hasPermission(user, "tickets.view_all"), user.teamIds]);
    return { teams: result.rows };
  }

  async list(user: AuthUser): Promise<SavedViewsResult> {
    if (!hasPermission(user, "tickets.view_team") && !hasPermission(user, "tickets.view_all")) {
      throw new ForbiddenException("You do not have permission to view organization saved views.");
    }
    const result = await this.database.query<{ organization_saved_views: unknown; personal_saved_views: unknown }>(`
      SELECT organizations.settings->'savedViews' AS organization_saved_views, users.saved_views AS personal_saved_views
      FROM organizations CROSS JOIN users WHERE organizations.id = 1 AND users.id = $1
    `, [user.id]);
    if (!result.rows[0]) throw new NotFoundException("Organization saved views are unavailable.");
    const organizationSavedViews = parseStoredViews(result.rows[0].organization_saved_views);
    const personalValue = result.rows[0].personal_saved_views;
    let isPersonalized = personalValue !== null && personalValue !== undefined;
    let preferences: PersonalSavedViewPreferences = { disabledOrganizationViewIds: [], customViews: [] };
    if (isPersonalized) {
      try {
        preferences = parsePersonalPreferences(personalValue, organizationSavedViews);
      } catch {
        isPersonalized = false;
      }
    }
    return buildSavedViewsResult(organizationSavedViews, preferences, isPersonalized);
  }

  async update(user: AuthUser, value: unknown): Promise<SavedViewsResult> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new BadRequestException("Enter the saved views to store.");
    }
    const record = value as Record<string, unknown>;
    const scope = record.scope === undefined ? "personal" : record.scope;
    if (scope === "personal") {
      if (!hasPermission(user, "tickets.view_team") && !hasPermission(user, "tickets.view_all")) {
        throw new ForbiddenException("You do not have permission to customize saved views.");
      }
      const current = await this.list(user);
      const preferences = record.customViews === undefined && Array.isArray(record.savedViews)
        ? parsePersonalPreferences(record.savedViews, current.organizationSavedViews)
        : parsePersonalPreferences({
          disabledOrganizationViewIds: record.disabledOrganizationViewIds ?? [],
          customViews: record.customViews ?? [],
        }, current.organizationSavedViews);
      const result = await this.database.query<{ saved_views: unknown }>(`
        UPDATE users SET saved_views = $1::jsonb WHERE id = $2 RETURNING saved_views
      `, [JSON.stringify(preferences), user.id]);
      if (!result.rows[0]) throw new NotFoundException("Your saved views could not be saved.");
      return this.list(user);
    }
    if (scope !== "organization") throw new BadRequestException("Choose personal or organization saved views.");
    if (!hasPermission(user, "admin.settings")) throw new ForbiddenException("You do not have permission to manage organization saved views.");
    const savedViews = parseSavedViews(record.savedViews);
    const result = await this.database.query<{ saved_views: unknown }>(`
      UPDATE organizations
      SET settings = settings || jsonb_build_object('savedViews', $1::jsonb), updated_at = now()
      WHERE id = 1
      RETURNING settings->'savedViews' AS saved_views
    `, [JSON.stringify(savedViews)]);
    if (!result.rows[0]) throw new NotFoundException("Organization saved views could not be saved.");
    await this.database.query(`
      INSERT INTO admin_audit_log (actor_id, event_key, entity_type, entity_id, details)
      VALUES ($1, 'saved_views_updated', 'organization', '1', $2::jsonb)
    `, [user.id, JSON.stringify({ count: savedViews.length })]);
    return this.list(user);
  }

  async resetPersonal(user: AuthUser): Promise<SavedViewsResult> {
    if (!hasPermission(user, "tickets.view_team") && !hasPermission(user, "tickets.view_all")) {
      throw new ForbiddenException("You do not have permission to customize saved views.");
    }
    await this.database.query("UPDATE users SET saved_views = NULL WHERE id = $1", [user.id]);
    return this.list(user);
  }
}

interface PersonalSavedViewPreferences {
  disabledOrganizationViewIds: string[];
  customViews: SavedViewInput[];
}

interface SavedViewsResult {
  savedViews: SavedViewInput[];
  organizationSavedViews: SavedViewInput[];
  customSavedViews: SavedViewInput[];
  disabledOrganizationViewIds: string[];
  isPersonalized: boolean;
}

function buildSavedViewsResult(
  organizationSavedViews: SavedViewInput[],
  preferences: PersonalSavedViewPreferences,
  isPersonalized: boolean,
): SavedViewsResult {
  const disabled = new Set(preferences.disabledOrganizationViewIds);
  return {
    savedViews: [...organizationSavedViews.filter((view) => !disabled.has(view.id)), ...preferences.customViews],
    organizationSavedViews,
    customSavedViews: preferences.customViews,
    disabledOrganizationViewIds: preferences.disabledOrganizationViewIds,
    isPersonalized,
  };
}

function parsePersonalPreferences(value: unknown, organizationViews: SavedViewInput[]): PersonalSavedViewPreferences {
  const organizationIds = new Set(organizationViews.map((view) => view.id));
  if (Array.isArray(value)) {
    // Older releases stored a full per-user copy of every visible view. Preserve custom
    // views and visibility choices, but keep organization views controlled by admins.
    const legacyViews = parseSavedViews(value);
    const legacyIds = new Set(legacyViews.map((view) => view.id));
    return {
      disabledOrganizationViewIds: organizationViews.filter((view) => !legacyIds.has(view.id)).map((view) => view.id),
      customViews: legacyViews.filter((view) => !organizationIds.has(view.id)),
    };
  }
  if (!value || typeof value !== "object") throw new BadRequestException("Enter valid personal saved-view settings.");
  const record = value as Record<string, unknown>;
  const disabledValue = record.disabledOrganizationViewIds ?? [];
  if (!Array.isArray(disabledValue) || disabledValue.length > 12 || disabledValue.some((id) => typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/i.test(id))) {
    throw new BadRequestException("Choose valid organization saved views to hide.");
  }
  if (new Set(disabledValue).size !== disabledValue.length) throw new BadRequestException("Remove duplicate organization views.");
  const disabledOrganizationViewIds = [...new Set(disabledValue as string[])].filter((id) => organizationIds.has(id));
  const customViews = parseSavedViews(record.customViews ?? []);
  if (customViews.some((view) => organizationIds.has(view.id))) {
    throw new BadRequestException("Shared organization views cannot be added as personal views.");
  }
  return { disabledOrganizationViewIds, customViews };
}

function parseStoredViews(value: unknown): SavedViewInput[] {
  if (value === null || value === undefined) return DEFAULT_SAVED_VIEWS;
  try { return parseSavedViews(value); } catch { return DEFAULT_SAVED_VIEWS; }
}
