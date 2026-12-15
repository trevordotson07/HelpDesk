import { BadRequestException, Body, Controller, ForbiddenException, Get, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { AuthUser } from '../auth/auth.types.js';
import { hasPermission } from '../auth/permissions.js';
import { UpdatesService } from './updates.service.js';

function admin(user:AuthUser){if(!hasPermission(user,'admin.settings'))throw new ForbiddenException('Organization settings permission is required.');}
@Controller('admin/updates')
export class UpdatesController {
  constructor(private readonly updates:UpdatesService){}
  @Get() status(@CurrentUser() user:AuthUser){admin(user);return this.updates.status();}
  @Patch() configure(@CurrentUser() user:AuthUser,@Body() body:unknown){
    admin(user);
    const input=body as {automatic?:unknown;channel?:unknown;emailEnabled?:unknown};
    if(!input || typeof input.automatic!=='boolean' || !['stable','beta'].includes(String(input.channel)) || typeof input.emailEnabled!=='boolean')throw new BadRequestException('Choose valid update preferences.');
    return this.updates.configure(input as {automatic:boolean;channel:'stable'|'beta';emailEnabled:boolean});
  }
  @Post('check') async check(@CurrentUser() user:AuthUser){admin(user);await this.updates.check(true);return this.updates.status();}
  @Get('notifications') notifications(@CurrentUser() user:AuthUser){admin(user);return this.updates.notifications(user.id);}
  @Post('read') read(@CurrentUser() user:AuthUser,@Body() body:{version?:unknown}){admin(user);if(typeof body?.version!=='string'||body.version.length>100)throw new BadRequestException();return this.updates.read(user.id,body.version);}
}
