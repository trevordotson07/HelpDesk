import { BadRequestException, Body, Controller, ForbiddenException, Get, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { DatabaseService } from '../database/database.service.js';
import { canUseWorkspace } from '../auth/permissions.js';
import type { AuthUser } from '../auth/auth.types.js';
const guides=['requester','agent','admin'] as const;
type Guide=typeof guides[number];
export const tutorialVersion=1;
@Controller('tutorials')
export class TutorialsController {
  constructor(private readonly db:DatabaseService){}
  private allowed(user:AuthUser,guide:Guide){return canUseWorkspace(user,guide);}
  @Get() async list(@CurrentUser() user:AuthUser){
    const rows=(await this.db.query<{guide:Guide;outcome:string}>('SELECT guide,outcome FROM user_tutorial_progress WHERE user_id=$1 AND version=$2',[user.id,tutorialVersion])).rows;
    return {version:tutorialVersion,guides:guides.filter(g=>this.allowed(user,g)).map(guide=>({guide,outcome:rows.find(r=>r.guide===guide)?.outcome??null}))};
  }
  @Post() async save(@CurrentUser() user:AuthUser,@Body() body:{guide?:unknown;outcome?:unknown}){
    if(!body || !guides.includes(body.guide as Guide) || !['dismissed','completed'].includes(String(body.outcome)))throw new BadRequestException('Choose a valid tutorial.');
    const guide=body.guide as Guide;
    if(!this.allowed(user,guide))throw new ForbiddenException();
    await this.db.query(`INSERT INTO user_tutorial_progress(user_id,guide,version,outcome) VALUES($1,$2,$3,$4)
      ON CONFLICT(user_id,guide,version) DO UPDATE SET outcome=EXCLUDED.outcome,updated_at=now()`,[user.id,guide,tutorialVersion,body.outcome]);
    return {ok:true};
  }
}
