import { Controller, ForbiddenException, Get } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { OrganizationFormsService } from "./organization-forms.service.js";

@Controller("forms")
export class FormsController {
  constructor(private readonly forms: OrganizationFormsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    if (!["tickets.view_own", "tickets.view_team", "tickets.view_all"].some((permission) => hasPermission(user, permission))) {
      throw new ForbiddenException("Ticket forms are not available to this account.");
    }
    return { categories: await this.forms.list() };
  }
}
