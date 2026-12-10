import { Controller, ForbiddenException, Get, Post } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import { hasPermission } from "../auth/permissions.js";
import type { AuthUser } from "../auth/auth.types.js";
import { TicketNotificationsService } from "./ticket-notifications.service.js";

@Controller("admin/integrations/teams")
export class TeamsNotificationsController {
  constructor(private readonly notifications: TicketNotificationsService) {}

  private authorize(user: AuthUser) {
    if (!hasPermission(user, "admin.settings")) throw new ForbiddenException("Administrator access is required.");
  }

  @Get()
  status(@CurrentUser() user: AuthUser) {
    this.authorize(user);
    return this.notifications.teamsStatus();
  }

  @Post("test")
  async test(@CurrentUser() user: AuthUser) {
    this.authorize(user);
    await this.notifications.sendTeamsTest();
    return { ok: true };
  }
}
