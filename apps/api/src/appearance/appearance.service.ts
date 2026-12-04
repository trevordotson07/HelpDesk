import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";
import type { OrganizationBranding } from "./appearance.types.js";
import { parseOrganizationBranding } from "./appearance.validation.js";

type BrandingRow = { name: string; logo_url: string | null; brand_color: string | null; default_theme: string | null };

@Injectable()
export class AppearanceService {
  constructor(private readonly database: DatabaseService) {}

  async getBranding(): Promise<OrganizationBranding> {
    const result = await this.database.query<BrandingRow>(`
      SELECT name, logo_url, brand_color, settings->>'defaultTheme' AS default_theme
      FROM organizations
      WHERE id = 1
    `);
    const row = result.rows[0];
    if (!row) throw new NotFoundException("Organization branding is unavailable.");
    return this.toBranding(row);
  }

  async updateBranding(user: AuthUser, value: unknown): Promise<OrganizationBranding> {
    this.requireAdministrator(user);
    const branding = parseOrganizationBranding(value);
    const result = await this.database.query<BrandingRow>(`
      UPDATE organizations
      SET name = $1,
        logo_url = $2,
        brand_color = $3,
        settings = settings || jsonb_build_object('defaultTheme', $4::text),
        updated_at = now()
      WHERE id = 1
      RETURNING name, logo_url, brand_color, settings->>'defaultTheme' AS default_theme
    `, [branding.name, branding.logoUrl, branding.brandColor, branding.defaultTheme]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException("Organization branding could not be saved.");
    return this.toBranding(row);
  }

  requireAdministrator(user: AuthUser): void {
    if (!hasPermission(user, "admin.branding")) throw new ForbiddenException("You do not have permission to change branding.");
  }

  private toBranding(row: BrandingRow): OrganizationBranding {
    return parseOrganizationBranding({
      name: row.name,
      logoUrl: row.logo_url,
      brandColor: row.brand_color,
      defaultTheme: row.default_theme === "dark" ? "dark" : "light",
    });
  }
}
