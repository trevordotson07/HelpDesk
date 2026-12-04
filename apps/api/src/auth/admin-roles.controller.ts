import { Body, Controller, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "./auth.types.js";
import { AdminRolesService } from "./admin-roles.service.js";
import { parseCreateRole, parseRoleKey, parseUpdateRole } from "./admin-roles.validation.js";

@Controller("admin/roles")
export class AdminRolesController {
  constructor(private readonly roles: AdminRolesService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return this.roles.list(user);
  }

  @Post()
  @HttpCode(201)
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return { role: await this.roles.create(user, parseCreateRole(body)) };
  }

  @Patch(":key")
  async update(@CurrentUser() user: AuthUser, @Param("key") key: string, @Body() body: unknown) {
    return { role: await this.roles.update(user, parseRoleKey(key), parseUpdateRole(body)) };
  }
}
