import { Readable } from "node:stream";
import { BadRequestException, Controller, Get, Query, StreamableFile } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { parseWorkspace } from "../tickets/ticket.validation.js";
import { DashboardService } from "./dashboard.service.js";

function reportFilters(query: { from?: string; to?: string; teamId?: string; priority?: string; status?: string; timeZone?: string }) {
  const from = query.from ?? "";
  const to = query.to ?? "";
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) throw new BadRequestException("Choose a valid report date range.");
  if (from && to && (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 > 365) throw new BadRequestException("Report date ranges can include up to 366 days.");
  if (query.teamId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(query.teamId)) throw new BadRequestException("Choose a valid team.");
  if (query.priority && !["low", "normal", "high", "urgent"].includes(query.priority)) throw new BadRequestException("Choose a valid priority.");
  if (query.status && !["new", "in_progress", "waiting_on_requester", "resolved", "closed", "cancelled"].includes(query.status)) throw new BadRequestException("Choose a valid ticket status.");
  if (query.timeZone) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: query.timeZone }); }
    catch { throw new BadRequestException("Choose a valid report timezone."); }
  }
  return { from, to, teamId: query.teamId || null, priority: query.priority || null, statusKey: query.status || null, timeZone: query.timeZone || null };
}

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

  @Get("reports/export")
  async export(@CurrentUser() user:AuthUser,@Query() query:Record<string,string>){
    const rows=await this.dashboard.exportReport(user,parseWorkspace(query.workspace??'requester'),reportFilters(query));
    return new StreamableFile(Readable.from(rows),{type:'text/csv; charset=utf-8',disposition:'attachment; filename="helpdesk-report.csv"'});
  }

  @Get("reports")
  getReports(@CurrentUser() user: AuthUser, @Query("workspace") workspace: string | undefined,
    @Query("from") from: string | undefined, @Query("to") to: string | undefined,
    @Query("teamId") teamId: string | undefined, @Query("priority") priority: string | undefined,
    @Query("status") status: string | undefined, @Query("timeZone") timeZone: string | undefined) {
    return this.dashboard.getReports(user, parseWorkspace(workspace ?? "requester"), reportFilters({ from, to, teamId, priority, status, timeZone }));
  }
}
