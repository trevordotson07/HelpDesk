import { Controller, ForbiddenException, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { AuthUser } from '../auth/auth.types.js';
import { hasPermission } from '../auth/permissions.js';
import { NotificationOutboxService } from './notification-outbox.service.js';

@Controller('admin/notification-deliveries')
export class NotificationOutboxController {
  constructor(private readonly outbox:NotificationOutboxService) {}
  private authorize(user:AuthUser) { if(!hasPermission(user,'admin.settings'))throw new ForbiddenException(); }
  @Get() async status(@CurrentUser() user:AuthUser) { this.authorize(user);return this.outbox.status(); }
  @Post(':id/retry') async retry(@CurrentUser() user:AuthUser,@Param('id') value:string) {
    this.authorize(user);
    if(!/^\d{1,18}$/.test(value) || !await this.outbox.retry(Number(value)))throw new NotFoundException('Delivery not found.');
    return {ok:true};
  }
}
