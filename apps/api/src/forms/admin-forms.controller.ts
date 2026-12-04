import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { OrganizationFormsService } from "./organization-forms.service.js";
import { parseCreateCategory, parseUpdateCategory } from "./forms.validation.js";

@Controller("admin/forms")
export class AdminFormsController {
  constructor(private readonly forms: OrganizationFormsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    this.forms.requireAdministrator(user);
    return this.forms.listForAdmin();
  }

  @Post("categories")
  @HttpCode(201)
  async createCategory(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    this.forms.requireAdministrator(user);
    return { category: await this.forms.createCategory(parseCreateCategory(body)) };
  }

  @Patch("categories/:key")
  @HttpCode(200)
  async updateCategory(@CurrentUser() user: AuthUser, @Param("key") key: string, @Body() body: unknown) {
    this.forms.requireAdministrator(user);
    if (!/^[a-z0-9_]{1,40}$/.test(key)) throw new BadRequestException("Choose a valid ticket category.");
    return { category: await this.forms.updateCategory(key, parseUpdateCategory(body)) };
  }
}
