import { Injectable } from "@nestjs/common";
import { MfaService } from "@nestjs/authentication";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import { isMfaEncryptionConfigured } from "./mfa-config.js";
import type { AuthUser } from "./auth.types.js";

@Injectable()
export class MfaPolicyService {
  constructor(
    private readonly mfa: MfaService,
    private readonly settings: OrganizationSettingsService,
  ) {}

  async requiresEnrollment(user: Pick<AuthUser, "id" | "roles">): Promise<boolean> {
    if (!isMfaEncryptionConfigured()) return false;
    const settings = await this.settings.get();
    if (!user.roles.some((role) => settings.mfa.requiredRoles.includes(role))) return false;
    return !(await this.mfa.isEnrolled(user.id));
  }

  async status(user: Pick<AuthUser, "id" | "roles">): Promise<{ configured: boolean; required: boolean; enrolled: boolean }> {
    const configured = isMfaEncryptionConfigured();
    const settings = await this.settings.get();
    const required = settings.mfa.requiredRoles.some((role) => user.roles.includes(role));
    return {
      configured,
      required,
      enrolled: configured ? await this.mfa.isEnrolled(user.id) : false,
    };
  }
}
