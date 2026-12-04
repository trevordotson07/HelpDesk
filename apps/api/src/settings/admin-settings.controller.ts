import { BadRequestException, Body, Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { isMfaEncryptionConfigured } from "../auth/mfa-config.js";
import { readSmtpConfiguration } from "../tickets/mailer.service.js";
import { OrganizationSettingsService } from "./organization-settings.service.js";
import { parseOrganizationSettings } from "./settings.validation.js";

@Controller("admin/settings")
export class AdminSettingsController {
  constructor(private readonly settings: OrganizationSettingsService) {}

  @Get()
  async get(@CurrentUser() user: AuthUser) {
    this.settings.requireAdministrator(user);
    return {
      settings: await this.settings.get(),
      smtpConfigured: readSmtpConfiguration() !== null,
      mfaConfigured: isMfaEncryptionConfigured(),
      availableMfaRoles: await this.settings.roleOptions(),
    };
  }

  @Patch()
  @HttpCode(200)
  async update(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.settings.requireAdministrator(user);
    const confirmation = retentionConfirmation(body);
    const parsed = parseOrganizationSettings(body);
    if (parsed.mfa.requiredRoles.length > 0 && !isMfaEncryptionConfigured()) {
      throw new BadRequestException("Set a valid TOTP_ENCRYPTION_KEY in the server environment and restart HelpDesk before requiring authenticator security.");
    }
    const settings = await this.settings.update(parsed, user.id, confirmation);
    return {
      settings,
      smtpConfigured: readSmtpConfiguration() !== null,
      mfaConfigured: isMfaEncryptionConfigured(),
      availableMfaRoles: await this.settings.roleOptions(),
    };
  }

  @Post("impact")
  @HttpCode(200)
  async previewUpdate(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.settings.requireAdministrator(user);
    const impact = await this.settings.previewUpdate(parseOrganizationSettings(body));
    return impact;
  }
}

function retentionConfirmation(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const confirmation = (value as Record<string, unknown>).confirmRetentionPurge;
  if (confirmation !== undefined && typeof confirmation !== "boolean") {
    throw new BadRequestException("Retention confirmation must be true or false.");
  }
  return confirmation === true;
}
