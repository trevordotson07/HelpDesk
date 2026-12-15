import { Injectable, Logger, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseService } from '../database/database.service.js';
import { compareVersions, parseVersion } from './release-version.js';

type Release = { version: string; url: string; publishedAt: string; prerelease: boolean; summary: string };
type State = { automatic:boolean; channel:'stable'|'beta'; email_enabled:boolean; checked_at:Date|null; attempted_at:Date|null; next_check_at:Date|null; manual_next_at:Date|null; etag:string|null; releases:Release[]; error:string|null };
const repository = 'https://api.github.com/repos/trevordotson07/HelpDesk/releases?per_page=100';
const interval = 24*60*60*1000;
export function installedVersion(): string {
  try { const version=JSON.parse(readFileSync(join(process.cwd(),'package.json'),'utf8')).version as string; return parseVersion(version)?version:'0.0.0'; }
  catch { return '0.0.0'; }
}
export function eligibleRelease(releases:Release[], channel:'stable'|'beta'): Release|null {
  return releases.filter(r=>parseVersion(r.version) && (channel==='beta' || !r.prerelease && !parseVersion(r.version)!.pre.length))
    .sort((a,b)=>compareVersions(b.version,a.version))[0] ?? null;
}
@Injectable()
export class UpdatesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger=new Logger(UpdatesService.name);
  private timer?:NodeJS.Timeout;
  private running=false;
  readonly version=installedVersion();
  constructor(private readonly db:DatabaseService){}
  onModuleInit(){this.timer=setInterval(()=>void this.check().catch(()=>undefined),60_000);this.timer.unref(); void this.check().catch(()=>undefined);}
  onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
  async status(){
    const s=(await this.db.query<State>('SELECT * FROM release_update_state WHERE id=1')).rows[0]!;
    const release=eligibleRelease(s.releases,s.channel);
    return {installedVersion:this.version,channel:s.channel,automatic:s.automatic,emailEnabled:s.email_enabled,
      checkedAt:s.checked_at,attemptedAt:s.attempted_at,manualNextAt:s.manual_next_at,error:s.error,release,
      available:!!release && compareVersions(release.version,this.version)>0};
  }
  async configure(input:{automatic:boolean;channel:'stable'|'beta';emailEnabled:boolean}){
    await this.db.query('UPDATE release_update_state SET next_check_at=CASE WHEN NOT automatic AND $1 THEN NULL ELSE next_check_at END,automatic=$1,channel=$2,email_enabled=$3 WHERE id=1',[input.automatic,input.channel,input.emailEnabled]);
    await this.notify();
    return this.status();
  }
  async check(manual=false){
    if(this.running)return;
    this.running=true;
    try {
      // Claim the check across instances before making a network request.
      const state=(await this.db.query<State>(`UPDATE release_update_state SET attempted_at=now(),next_check_at=now()+interval '10 minutes',manual_next_at=now()+interval '10 minutes'
        WHERE id=1 AND (($1::boolean AND (manual_next_at IS NULL OR manual_next_at<=now()))
          OR (NOT $1::boolean AND automatic AND (next_check_at IS NULL OR next_check_at<=now())
            AND (manual_next_at IS NULL OR manual_next_at<=now())))
        RETURNING *`,[manual])).rows[0];
      if(!state)return;
      try {
        const response=await fetch(repository,{headers:{Accept:'application/vnd.github+json','User-Agent':'HelpDesk-release-check',...(state.etag?{'If-None-Match':state.etag}:{})},signal:AbortSignal.timeout(15_000)});
        let releases=state.releases;
        if(response.status!==304){
          if(!response.ok)throw new Error(response.status===403 || response.status===429?'GitHub rate limit or access restriction.':'GitHub could not be reached.');
          const raw=await response.json() as Array<{tag_name:string;html_url:string;published_at:string;prerelease:boolean;draft:boolean;body:string|null}>;
          if(!Array.isArray(raw))throw new Error('Invalid release response.');
          releases=raw.filter(r=>!r.draft && typeof r.tag_name==='string' && parseVersion(r.tag_name) &&
            typeof r.html_url==='string' && /^https:\/\/github\.com\/trevordotson07\/HelpDesk\/releases\/tag\/[A-Za-z0-9._%+-]+$/i.test(r.html_url) && Number.isFinite(Date.parse(r.published_at)))
            .map(r=>({version:r.tag_name.replace(/^v/,''),url:r.html_url,publishedAt:r.published_at,prerelease:r.prerelease,summary:(r.body??'').slice(0,1500)}));
        }
        await this.db.query(`UPDATE release_update_state SET releases=$1::jsonb,etag=$2,checked_at=now(),error=NULL,next_check_at=now()+interval '24 hours' WHERE id=1`,[JSON.stringify(releases),response.status===304?state.etag:response.headers.get('etag')]);
        await this.notify();
      } catch(error){
        const message=error instanceof Error && ['GitHub rate limit or access restriction.','GitHub could not be reached.'].includes(error.message)?error.message:'Release check failed. Check outbound HTTPS access.';
        await this.db.query(`UPDATE release_update_state SET error=$1,next_check_at=now()+interval '1 hour' WHERE id=1`,[message]);
        this.logger.warn(message);
      }
    } finally {this.running=false;}
  }
  private async notify(){
    await this.db.transaction(async()=>{
      const status=await this.status();
      if(!status.available || !status.release)return;
      const release=status.release;
      const users=(await this.db.query<{id:string;email:string;email_notifications:boolean;in_app_notifications:boolean}>(`SELECT DISTINCT u.id,u.email,u.email_notifications,u.in_app_notifications FROM users u
        JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
        WHERE u.is_active AND r.permissions ? 'admin.settings'`)).rows;
      for(const user of users){
        await this.db.query(`INSERT INTO release_update_notifications(user_id,version) VALUES($1,$2) ON CONFLICT DO NOTHING`,[user.id,release.version]);
        if(status.emailEnabled && process.env.SMTP_HOST?.trim() && user.email_notifications){
          const claim=await this.db.query(`UPDATE release_update_notifications SET email_queued=true WHERE user_id=$1 AND version=$2 AND NOT email_queued RETURNING version`,[user.id,release.version]);
          if(claim.rowCount)await this.db.query(`INSERT INTO notification_outbox(channel,recipient,event_key,payload) VALUES('email',$1,'release_update',$2::jsonb)`,
            [user.email,JSON.stringify({to:user.email,subject:'HelpDesk update available',text:`HelpDesk ${release.version} is available. Review the release and back up before upgrading.\n${release.url}`})]);
        }
      }
    });
  }
  async notifications(id:string){
    const state=await this.status();
    if(!state.available || !state.release)return [];
    return (await this.db.query<{version:string;created_at:Date;read_at:Date|null}>(`SELECT n.version,n.created_at,n.read_at FROM release_update_notifications n JOIN users u ON u.id=n.user_id WHERE n.user_id=$1 AND n.version=$2 AND u.in_app_notifications`,[id,state.release.version])).rows;
  }
  async read(id:string,version:string){await this.db.query('UPDATE release_update_notifications SET read_at=COALESCE(read_at,now()) WHERE user_id=$1 AND version=$2',[id,version]);}
}
