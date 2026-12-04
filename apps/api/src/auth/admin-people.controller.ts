import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import { Throttle, minutes } from "@nestjs/throttler";
import type { AuthUser } from "./auth.types.js";
import { AdminPeopleService } from "./admin-people.service.js";
import { parseAccountId, parseCreateAccount, parseUpdateAccount } from "./admin-people.validation.js";
import { AccountInvitationsService } from "./account-invitations.service.js";
import { accountEmail } from "./account-email.js";

@Controller("admin/people")
export class AdminPeopleController {
  constructor(private readonly people: AdminPeopleService, private readonly invitations: AccountInvitationsService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const [directory, invitationInfo] = await Promise.all([
      this.people.list(user),
      this.invitations.list(user),
    ]);
    return { ...directory, ...invitationInfo };
  }

  @Post()
  @HttpCode(201)
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const roleKeys = await this.people.availableRoleKeys(user);
    return this.people.create(user, parseCreateAccount(body, roleKeys));
  }

  @Post("invitations")
  @HttpCode(201)
  @Throttle({
    default: { limit: 10, ttl: minutes(60) },
    email: { limit: 3, ttl: minutes(60), getTracker: accountEmail },
  })
  async invite(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const roleKeys = await this.people.availableRoleKeys(user);
    const invitation = await this.invitations.create(user, parseCreateAccount(body, roleKeys));
    return { invitation };
  }

  @Delete("invitations/:invitationId")
  @HttpCode(204)
  async revokeInvitation(@CurrentUser() user: AuthUser, @Param("invitationId") invitationId: string): Promise<void> {
    await this.invitations.revoke(user, parseAccountId(invitationId));
  }

  @Patch(":accountId")
  async update(@CurrentUser() user: AuthUser, @Param("accountId") accountId: string, @Body() body: unknown) {
    const id = parseAccountId(accountId);
    const roleKeys = await this.people.availableRoleKeys(user);
    return { account: await this.people.update(user, id, parseUpdateAccount(body, roleKeys)) };
  }
}
