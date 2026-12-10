import assert from 'node:assert/strict';
import test from 'node:test';
import type { DatabaseService } from '../src/database/database.service.ts';
import type { MailerService } from '../src/tickets/mailer.service.ts';
import type { TeamsWebhookService } from '../src/tickets/teams-webhook.service.ts';
import { NotificationOutboxService } from '../src/tickets/notification-outbox.service.ts';

test('outbox retains failed email and retries a later delivery without duplicating a sent message',async()=>{
  let attempts=0;let status='pending';let claimed=0;const sent:string[]=[];
  const db={query:async(sql:string,values:unknown[]=[])=>{
    if(sql.includes('UPDATE notification_outbox SET attempts')){if(status!=='pending')return {rows:[]};claimed++;return {rows:[{id:1,channel:'email',recipient:'person@example.test',event_key:'ticket_email',payload:{to:'person@example.test',subject:'Ticket update',text:'Changed'},attempts:claimed}]};}
    if(sql.includes('AS allowed'))return {rows:[{allowed:true}]};
    if(sql.includes("status='sent'")){status='sent';return {rows:[]};}
    if(sql.includes("status=CASE")){status='pending';assert.match(String(values[1]),/temporary/);return {rows:[]};}
    return {rows:[]};
  }} as unknown as DatabaseService;
  const mailer={isConfigured:true,send:async(message:{to:string})=>{attempts++;if(attempts===1)throw new Error('temporary SMTP failure');sent.push(message.to);}} as unknown as MailerService;
  const teams={getStatus:()=>({events:{}})} as unknown as TeamsWebhookService;
  const outbox=new NotificationOutboxService(db,mailer,teams);
  await outbox.flush();assert.equal(attempts,1);assert.equal(status,'pending');
  await outbox.flush();assert.equal(attempts,2);assert.deepEqual(sent,['person@example.test']);assert.equal(status,'sent');
  await outbox.flush();assert.equal(attempts,2);
});

test('outbox does not send to an account that later disabled email',async()=>{
  let skipped=false;let sent=false;
  const db={query:async(sql:string)=>{
    if(sql.includes('UPDATE notification_outbox SET attempts'))return {rows:[{id:2,channel:'email',recipient:'person@example.test',event_key:'ticket_email',payload:{to:'person@example.test',subject:'Update',text:'Text'},attempts:1}]};
    if(sql.includes('AS allowed'))return {rows:[{allowed:false}]};
    if(sql.includes("status='skipped'"))skipped=true;
    return {rows:[]};
  }} as unknown as DatabaseService;
  const outbox=new NotificationOutboxService(db,{isConfigured:true,send:async()=>{sent=true;}} as unknown as MailerService,{getStatus:()=>({events:{}})} as unknown as TeamsWebhookService);
  await outbox.flush();assert.equal(skipped,true);assert.equal(sent,false);
});
