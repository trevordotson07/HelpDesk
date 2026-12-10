import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException, BadRequestException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { MailerService } from "../src/tickets/mailer.service.js";
import { AutomationService } from "../src/tickets/automation.service.js";
const admin={roles:["admin"]} as AuthUser;
test("automation rejects non-admin configuration and invalid timed thresholds",async()=>{
 const service=new AutomationService({} as DatabaseService,{} as MailerService);
 await assert.rejects(service.list({roles:["agent"]} as AuthUser),ForbiddenException);
 await assert.rejects(service.save(admin,{name:"Reminder",triggerKey:"reminder",afterHours:0}),BadRequestException);
});
test('a custom settings manager can read automation rules',async()=>{
 const service=new AutomationService({query:async()=>({rows:[{id:'rule'}]})} as unknown as DatabaseService,{} as MailerService);
 assert.deepEqual(await service.list({roles:['custom'],permissions:['admin.settings']} as AuthUser),[{id:'rule'}]);
});
test("scheduled rules suppress duplicate runs before applying actions or sending mail",async()=>{
 const calls:string[]=[];
 const client={query:async(sql:string)=>{calls.push(sql);if(sql.startsWith("SELECT t.id"))return {rowCount:1,rows:[{id:"ticket"}]};if(sql.startsWith("SELECT r.id"))return {rows:[{rule_id:"rule",ticket_id:"ticket",trigger_key:"reminder"}]};return {rows:[],rowCount:0};}};
 const db={transaction:async(fn:(c:unknown)=>Promise<void>)=>fn(client),afterCommit:async()=>{throw Error("Should not schedule email for a duplicate run");}};
 const service=new AutomationService(db as unknown as DatabaseService,{isConfigured:true} as MailerService);
 await service.scheduled();
 assert.equal(calls.length,3);
 assert.ok(calls[0]!.includes("NOT EXISTS"));
 assert.ok(calls[0]!.includes("'resolved','cancelled','closed'"));
 assert.match(calls[0]!, /t\.primary_assignee_id IS NULL AND NOT EXISTS\(SELECT 1 FROM ticket_co_assignees/);
 assert.match(calls[1]!, /t\.primary_assignee_id IS NULL AND NOT EXISTS\(SELECT 1 FROM ticket_co_assignees/);
});
test("reminder delivery retains failed mail for retry and marks only successful mail sent",async()=>{
 const queries:string[]=[];
 const db={query:async(sql:string)=>{queries.push(sql);if(sql.startsWith("SELECT 1 FROM users"))return {rowCount:1,rows:[{}]};return {rows:sql.includes("RETURNING *")?[{id:1,recipient:"agent@example.test",subject:"Reminder",body:"Review ticket"}]:[]};}};
 let fail=true;
 const mailer={isConfigured:true,send:async()=>{if(fail)throw Error("SMTP unavailable");}};
 const service=new AutomationService(db as unknown as DatabaseService,mailer as unknown as MailerService);
 await service.deliverMail();assert.equal(queries.length,2);assert.ok(queries[0]!.includes("next_attempt_at=now()+interval '5 minutes'"));
 fail=false;await service.deliverMail();assert.ok(queries.some(q=>q.includes("SET sent_at=now()")));
});
test("reminders are queued while mail is unavailable and refer to their ticket",async()=>{
 const calls:Array<{sql:string;values?:unknown[]}>=[];
 const client={query:async(sql:string,values?:unknown[])=>{calls.push({sql,values});
  if(sql.startsWith('SELECT r.id'))return {rows:[{rule_id:'rule',ticket_id:'ticket',trigger_key:'reminder'}]};
  if(sql.startsWith('SELECT t.id'))return {rowCount:1,rows:[{ticket_id:'ticket',rule_id:'rule',trigger_key:'reminder'}]};
  if(sql.startsWith('INSERT INTO automation_runs'))return {rowCount:1,rows:[{}]};
  if(sql.startsWith('SELECT DISTINCT u.email'))return {rows:[{email:'agent@example.test'}]};
  return {rows:[],rowCount:1};
 }};
 const db={transaction:async(fn:(c:unknown)=>Promise<void>)=>fn(client)};
 await new AutomationService(db as unknown as DatabaseService,{isConfigured:false} as MailerService).scheduled();
 const queued=calls.find(call=>call.sql.includes('INSERT INTO automation_mail_outbox'));
 assert.ok(queued);assert.equal(queued.values?.[3],'ticket');
});
test('scheduled rules skip tickets that no longer match when locked',async()=>{
 const calls:string[]=[];
 const client={query:async(sql:string)=>{calls.push(sql);if(sql.startsWith('SELECT r.id'))return {rows:[{ticket_id:'ticket',rule_id:'rule'}]};return {rowCount:0,rows:[]};}};
 const db={transaction:async(fn:(c:unknown)=>Promise<void>)=>fn(client)};
 await new AutomationService(db as unknown as DatabaseService,{isConfigured:false} as MailerService).scheduled();
 assert.equal(calls.length,2);
 assert.match(calls[1]!,/r\.enabled/);
 assert.match(calls[1]!,/r\.priority_key IS NULL/);
 assert.match(calls[1]!,/FOR UPDATE OF t,r/);
});
