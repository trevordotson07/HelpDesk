import { Body, Controller, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { TeamsService } from "./teams.service.js";
import { parseCreateTeam, parseTeamId, parseUpdateTeam } from "./teams.validation.js";

@Controller("admin/teams")
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return this.teams.list(user);
  }

  @Post()
  @HttpCode(201)
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.teams.create(user, parseCreateTeam(body));
  }

  @Put(":teamId")
  async update(@CurrentUser() user: AuthUser, @Param("teamId") teamId: string, @Body() body: unknown) {
    return this.teams.update(user, parseTeamId(teamId), parseUpdateTeam(body));
  }
}
