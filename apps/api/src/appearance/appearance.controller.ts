import { Body, Controller, Get, HttpCode, Patch } from "@nestjs/common";
import { CurrentUser, Public } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { AppearanceService } from "./appearance.service.js";

@Controller("branding")
export class PublicBrandingController {
  constructor(private readonly appearance: AppearanceService) {}

  @Public()
  @Get()
  async getBranding() {
    return { branding: await this.appearance.getBranding() };
  }
}

@Controller("admin/branding")
export class AdminBrandingController {
  constructor(private readonly appearance: AppearanceService) {}

  @Get()
  async getBranding(@CurrentUser() user: AuthUser) {
    this.appearance.requireAdministrator(user);
    return { branding: await this.appearance.getBranding() };
  }

  @Patch()
  @HttpCode(200)
  async updateBranding(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return { branding: await this.appearance.updateBranding(user, body) };
  }
}
