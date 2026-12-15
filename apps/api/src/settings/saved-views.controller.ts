import { Body, Controller, Delete, Get, HttpCode, Put } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { SavedViewsService } from "./saved-views.service.js";

@Controller("saved-views")
export class SavedViewsController {
  constructor(private readonly savedViews: SavedViewsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.savedViews.list(user);
  }

  @Get("teams")
  teams(@CurrentUser() user: AuthUser) {
    return this.savedViews.listTeams(user);
  }

  @Put()
  @HttpCode(200)
  update(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.savedViews.update(user, body);
  }

  @Delete("mine")
  @HttpCode(200)
  resetPersonal(@CurrentUser() user: AuthUser) {
    return this.savedViews.resetPersonal(user);
  }
}
