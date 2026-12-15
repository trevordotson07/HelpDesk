import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { MailerService, type OutgoingEmail } from './mailer.service.js';
import { TeamsWebhookService, type TeamsNoticeEvent, type TeamsTicketNotice } from './teams-webhook.service.js';

type Row = { id:number; channel:'email'|'teams'; recipient:string|null; event_key:string; payload:OutgoingEmail | {event:TeamsNoticeEvent;ticket:TeamsTicketNotice}; attempts:number };

@Injectable()
export class NotificationOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationOutboxService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly database:DatabaseService,private readonly mailer:MailerService,private readonly teams:TeamsWebhookService) {}

  onModuleInit() { this.timer=setInterval(()=>void this.flush(),30_000);this.timer.unref();void this.flush(); }
  onModuleDestroy() { if(this.timer)clearInterval(this.timer); }

  async email(message:OutgoingEmail,eventKey:string):Promise<void> {
    await this.database.query(`INSERT INTO notification_outbox(channel,recipient,event_key,payload) VALUES('email',$1,$2,$3::jsonb)`,[message.to,eventKey,JSON.stringify(message)]);
    void this.flush();
  }

  async teamsNotice(event:TeamsNoticeEvent,ticket:TeamsTicketNotice):Promise<void> {
    if(!this.teams.getStatus().events[event])return;
    await this.database.query(`INSERT INTO notification_outbox(channel,event_key,payload) VALUES('teams',$1,$2::jsonb)`,[event,JSON.stringify({event,ticket})]);
    void this.flush();
  }

  async flush():Promise<void> {
    if(this.running)return;
    this.running=true;
    try {
      const claimed=await this.database.query<Row>(`UPDATE notification_outbox SET attempts=attempts+1,next_attempt_at=now()+interval '2 minutes' WHERE id IN (SELECT id FROM notification_outbox WHERE status='pending' AND next_attempt_at<=now() ORDER BY id LIMIT 25 FOR UPDATE SKIP LOCKED) RETURNING id,channel,recipient,event_key,payload,attempts`);
      for(const row of claimed.rows) {
        try {
          if(row.channel==='email') {
            const message=row.payload as OutgoingEmail;
            const allowed=await this.database.query<{allowed:boolean}>(`SELECT NOT EXISTS(SELECT 1 FROM users WHERE lower(email)=lower($1) AND (is_active=false OR email_notifications=false)) AS allowed`,[message.to]);
            if(!allowed.rows[0]?.allowed) { await this.database.query(`UPDATE notification_outbox SET status='skipped',delivered_at=now(),last_error='Recipient disabled email or account' WHERE id=$1`,[row.id]);continue; }
            if(row.event_key==='release_update'){
              const enabled=await this.database.query<{enabled:boolean}>("SELECT email_enabled AS enabled FROM release_update_state WHERE id=1");
              if(!enabled.rows[0]?.enabled){await this.database.query("UPDATE notification_outbox SET status='skipped',delivered_at=now(),last_error='Update email disabled' WHERE id=$1",[row.id]);continue;}
            }
            if(!this.mailer.isConfigured)throw new Error('SMTP is not configured');
            await this.mailer.send(message);
          } else {
            const payload=row.payload as {event:TeamsNoticeEvent;ticket:TeamsTicketNotice};
            if(!this.teams.getStatus().events[payload.event]) { await this.database.query(`UPDATE notification_outbox SET status='skipped',delivered_at=now(),last_error='Teams event disabled' WHERE id=$1`,[row.id]);continue; }
            await this.teams.send(payload.event,payload.ticket);
          }
          await this.database.query(`UPDATE notification_outbox SET status='sent',delivered_at=now(),last_error=NULL WHERE id=$1`,[row.id]);
        } catch(error) {
          const message=error instanceof Error ? error.message.slice(0,300) : 'Delivery failed';
          this.logger.warn(`Delivery ${row.id} failed; ${row.attempts>=10?'manual retry required':'queued for retry'}.`);
          await this.database.query(`UPDATE notification_outbox SET status=CASE WHEN attempts>=10 THEN 'failed' ELSE 'pending' END,next_attempt_at=now()+make_interval(mins => LEAST(360, power(2, LEAST(attempts,8))::integer)),last_error=$2 WHERE id=$1`,[row.id,message]);
        }
      }
    } catch(error) { this.logger.warn(`Delivery pass failed: ${error instanceof Error?error.message:'Unknown error'}`); }
    finally { this.running=false; }
  }

  async status() {
    const counts=await this.database.query<{status:string;count:number}>(`SELECT status,count(*)::int AS count FROM notification_outbox GROUP BY status`);
    const failures=await this.database.query<{id:number;channel:string;recipient:string|null;event_key:string;attempts:number;last_error:string|null;created_at:Date}>(`SELECT id,channel,recipient,event_key,attempts,last_error,created_at FROM notification_outbox WHERE status='failed' ORDER BY created_at DESC LIMIT 100`);
    return {counts:counts.rows,failures:failures.rows};
  }

  async retry(id:number) {
    const result=await this.database.query(`UPDATE notification_outbox SET status='pending',attempts=0,next_attempt_at=now(),last_error=NULL WHERE id=$1 AND status='failed' RETURNING id`,[id]);
    if(result.rowCount)void this.flush();
    return Boolean(result.rowCount);
  }
}
