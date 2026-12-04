import { Controller, Get, Query } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { parseWorkspace } from "../tickets/ticket.validation.js";
import { DashboardService } from "./dashboard.service.js";

@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  getOverview(
    @CurrentUser() user: AuthUser,
    @Query("workspace") workspace: string | undefined,
  ) {
    return this.dashboard.getOverview(user, parseWorkspace(workspace ?? "requester"));
  }
}
