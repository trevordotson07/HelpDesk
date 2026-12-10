import test from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException, BadRequestException, NotFoundException } from '@nestjs/common';
import { EquipmentController } from '../src/tickets/equipment.controller.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { MailerService } from '../src/tickets/mailer.service.js';
import type { TicketsService } from '../src/tickets/tickets.service.js';
import type { AuthUser } from '../src/auth/auth.types.js';
const user:AuthUser={id:'8402db82-5bf6-4cbd-97e1-36641197635a',email:'person@example.test',displayName:'Person',roles:['requester'],teamIds:[]};
const requestId='048c0ba4-327f-440e-a0d2-f1a5162a3a99';
function controller(row:Record<string,unknown>, access:()=>Promise<unknown>=async()=>({})) {
 const client={query:async()=>({rows:[row]})};
 return new EquipmentController({transaction:async(fn:Function)=>fn(client)} as unknown as DatabaseService,{get:access} as unknown as TicketsService,{} as MailerService);
}
test('equipment requester cannot approve their own pending request',async()=>{
 const service=controller({status:'pending',requester_id:user.id,approver_ids:[]});
 await assert.rejects(service.update(user,requestId,{status:'approved'}),ForbiddenException);
});
test('equipment receipt can only be confirmed by original requester',async()=>{
 const service=controller({status:'delivered',requester_id:'someone-else',approver_ids:[]});
 await assert.rejects(service.update(user,requestId,{status:'confirmed'}),ForbiddenException);
});
test('equipment fulfillment cannot skip ordering or setup',async()=>{
 const service=controller({status:'approved',requester_id:user.id,approver_ids:[]});
 await assert.rejects(service.update({...user,roles:['admin']},requestId,{status:'delivered'}),BadRequestException);
});
test('equipment fulfillment obeys underlying ticket team access',async()=>{
 let checked=false;
 const service=controller({status:'approved',ticket_id:requestId,approver_ids:[]},async()=>{checked=true;throw new ForbiddenException();});
 await assert.rejects(service.update({...user,roles:['agent']},requestId,{status:'ordered'}),ForbiddenException);assert.equal(checked,true);
});
test('configured approver and administrator still cannot approve their own request',async()=>{
 const service=controller({status:'pending',requester_id:user.id,approver_ids:[user.id]});
 await assert.rejects(service.update({...user,roles:['admin']},requestId,{status:'approved'}),/different person/);
});
test('catalog rejects invalid approval rules and unavailable approvers',async()=>{
 const db={query:async()=>({rows:[]})} as unknown as DatabaseService;
 const service=new EquipmentController(db,{} as TicketsService,{} as MailerService);
 const admin={...user,roles:['admin']};
 await assert.rejects(service.catalog(admin,{name:'Laptop',approvalMinimum:-1}),BadRequestException);
 await assert.rejects(service.catalog(admin,{name:'Laptop',approverIds:[requestId]}),BadRequestException);
});
test('request quantity cannot bypass approval threshold',async()=>{
 const db={transaction:async(fn:Function)=>fn(),query:async()=>({rows:[{id:requestId,name:'Laptop',available:true}]})} as unknown as DatabaseService;
 const service=new EquipmentController(db,{} as TicketsService,{} as MailerService);
 for(const quantity of [0,-1,1.5,'not-a-number']) await assert.rejects(service.request(user,{itemId:requestId,justification:'Work',customFields:{quantity}}),BadRequestException);
});
test('only settings managers can edit catalog details and invalid prices are rejected',async()=>{
 const calls: unknown[][]=[];
 const db={query:async(_sql:string,values:unknown[])=>{calls.push(values);return {rows:[{id:requestId}]};}} as unknown as DatabaseService;
 const service=new EquipmentController(db,{} as TicketsService,{} as MailerService);
 await assert.rejects(service.details(user,requestId,{name:'Laptop',price:100,description:''}),ForbiddenException);
 const admin={...user,roles:['admin']};
 await assert.rejects(service.details(admin,requestId,{name:'Laptop',price:-1,description:''}),BadRequestException);
 await service.details(admin,requestId,{name:' New laptop ',price:'100.50',description:'  Standard model  '});
 assert.deepEqual(calls[0],[requestId,'New laptop','Standard model',100.5,null]);
});
test('equipment request requires an available option and stores the selection',async()=>{
 let inserted:unknown[]=[];
 const db={transaction:async(fn:Function)=>fn(),query:async(sql:string,params:unknown[])=>{
  if(sql.startsWith('SELECT * FROM equipment_catalog'))return {rows:[{id:requestId,name:'Laptop',price:100,approval_required:false,approver_ids:[],options:['13 inch','15 inch']}]};
  inserted=params;return {rows:[{status:'approved'}]};
 }} as unknown as DatabaseService;
 let description='';
 const tickets={create:async(_user:unknown,input:{description:string})=>{description=input.description;return {id:requestId};}} as unknown as TicketsService;
 const service=new EquipmentController(db,tickets,{} as MailerService);
 await assert.rejects(service.request(user,{itemId:requestId,justification:'Work'}),BadRequestException);
 await assert.rejects(service.request(user,{itemId:requestId,justification:'Work',option:'17 inch'}),BadRequestException);
 await assert.rejects(service.request(user,{itemId:requestId,justification:'Work',option:'Other'}),BadRequestException);
 await service.request(user,{itemId:requestId,justification:'Work',option:'15 inch'});
 assert.equal(inserted[7],'15 inch');
 assert.equal(description,'Work\n\nSelected option: 15 inch');
 await service.request(user,{itemId:requestId,justification:'Work',option:'Other',otherOption:'  17 inch  '});
 assert.equal(inserted[7],'Other: 17 inch');
 assert.equal(description,'Work\n\nSelected option: Other: 17 inch');
});
test('requester-specific approval rules preserve the everyone default',async()=>{
 let selected:string[]=[]; let status='';
 const db={transaction:async(fn:Function)=>fn(),afterCommit:async()=>{},query:async(sql:string,params:unknown[])=>{
  if(sql.startsWith('SELECT * FROM equipment_catalog'))return {rows:[{id:requestId,name:'Laptop',price:100,approval_required:true,approval_minimum:0,approver_ids:[],approval_requester_ids:selected}]};
  if(sql.includes('INSERT INTO equipment_requests')){status=String(params[3]);return {rows:[{status}]};}
  return {rows:[]};
 }} as unknown as DatabaseService;
 const service=new EquipmentController(db,{create:async()=>({id:requestId})} as unknown as TicketsService,{} as MailerService);
 await service.request(user,{itemId:requestId,justification:'Work'});assert.equal(status,'pending');
 selected=[requestId];await service.request(user,{itemId:requestId,justification:'Work'});assert.equal(status,'approved');
 selected=[user.id];await service.request(user,{itemId:requestId,justification:'Work'});assert.equal(status,'pending');
});
test('equipment types are linked to an active requester form',async()=>{
 const calls:{sql:string;values:unknown[]}[]=[];
 const db={query:async(sql:string,values:unknown[])=>{
  calls.push({sql,values});
  if(sql.startsWith('SELECT id FROM users'))return {rows:[]};
  if(sql.startsWith('SELECT key FROM ticket_categories'))return {rows:[{key:'equipment_request'}],rowCount:1};
  return {rows:[{id:requestId,request_category_key:'equipment_request'}]};
 }} as unknown as DatabaseService;
 const service=new EquipmentController(db,{} as TicketsService,{} as MailerService);
 await service.catalog({...user,roles:['admin']},{name:'Laptop',requestCategoryKey:'equipment_request'});
 assert.equal(calls.at(-1)?.values[8],'equipment_request');
 assert.match(calls.at(-1)?.sql??'',/request_category_key/);
});
test('other equipment requests create an approval queue entry without catalog inventory',async()=>{
 let requestValues:unknown[]=[];let ticketInput:Record<string,unknown>={};
 const db={transaction:async(fn:Function)=>fn(),afterCommit:async(callback:()=>Promise<void>)=>callback(),query:async(sql:string,values:unknown[])=>{
  if(sql.includes('INSERT INTO equipment_requests')){requestValues=values;return {rows:[{id:requestId,item_name:'Other equipment',status:'pending'}]};}
  return {rows:[]};
 }} as unknown as DatabaseService;
 const tickets={create:async(_user:unknown,input:Record<string,unknown>)=>{ticketInput=input;return {id:requestId};}} as unknown as TicketsService;
 const mailer={send:async()=>{}} as unknown as MailerService;
 const service=new EquipmentController(db,tickets,mailer);
 const result=await service.otherRequest(user,{justification:'Need a specialty adapter',customFields:{itemName:'changed',businessReason:'changed'}});
 assert.equal(result.status,'pending');
 assert.equal(requestValues[1],'Need a specialty adapter');
 assert.equal(requestValues[2],requestId);
 assert.equal(ticketInput.title,'Equipment request: Other equipment');
 assert.deepEqual(ticketInput.customFields,{itemName:'Other equipment',businessReason:'Need a specialty adapter'});
});
test('equipment requests allow removed default form fields and protect supplied item details',async()=>{
 const db={transaction:async(fn:Function)=>fn(),query:async(sql:string)=>sql.startsWith('SELECT * FROM equipment_catalog')?{rows:[{id:requestId,name:'Laptop',price:100,approval_required:false,approver_ids:[]}]}:{rows:[{status:'approved'}]}} as unknown as DatabaseService;
 let submitted:Record<string,unknown>={};
 const tickets={create:async(_user:unknown,input:Record<string,unknown>)=>{submitted=input;return {id:requestId};}} as unknown as TicketsService;
 const service=new EquipmentController(db,tickets,{} as MailerService);
 await service.request(user,{itemId:requestId,justification:'Work',customFields:{customOption:'USB-C'}});
 assert.deepEqual(submitted.customFields,{customOption:'USB-C'});
 await service.request(user,{itemId:requestId,justification:'Work',customFields:{itemName:'Other',businessReason:'Other'}});
 assert.deepEqual(submitted.customFields,{itemName:'Laptop',businessReason:'Work'});
});

test('equipment decision and linked ticket status are written together',async()=>{
 const statements:string[]=[];
 const row={id:requestId,status:'pending',ticket_id:requestId,requester_id:'another-user',approver_ids:[user.id]};
 const client={query:async(sql:string)=>{
  statements.push(sql);
  if(sql.startsWith('SELECT ticket_id FROM equipment_requests'))return {rows:[{ticket_id:requestId}]};
  if(sql.includes('FROM tickets ticket JOIN ticket_statuses'))return {rows:[{state_group:'active',status_key:'new'}]};
  if(sql.startsWith('SELECT * FROM equipment_requests'))return {rows:[row]};
  if(sql.startsWith('UPDATE equipment_requests'))return {rows:[{...row,status:'declined'}]};
  return {rows:[]};
 }};
 const db={transaction:async(fn:Function)=>fn(client),afterCommit:async()=>{}} as unknown as DatabaseService;
 const service=new EquipmentController(db,{} as TicketsService,{} as MailerService);
 await service.update(user,requestId,{status:'declined'});
 assert.ok(statements.some(sql=>sql.includes("status_id=(SELECT id FROM ticket_statuses WHERE key=$2)")));
 assert.ok(statements.some(sql=>sql.includes("'ticket_status_changed'")));
 assert.ok(statements.some(sql=>sql.includes("'equipment_status_changed'")));
});

test('named pending approvers can review public ticket details and their access is audited',async()=>{
 const queries:string[]=[];
 const db={query:async(sql:string)=>{
  queries.push(sql);
  if(sql.includes('FROM equipment_requests WHERE id='))return {rows:[{id:requestId,ticket_id:requestId,status:'pending',requester_id:'another-user',approver_ids:[user.id]}]};
  if(sql.includes('FROM tickets WHERE id='))return {rows:[{id:requestId,title:'Laptop',description:'Needed for work',custom_fields:{memory:'32 GB'}}]};
  if(sql.includes('FROM ticket_comments'))return {rows:[{author_name:'Requester',body:'Public detail',created_at:new Date()}]};
  return {rows:[]};
 }} as unknown as DatabaseService;
 const service=new EquipmentController(db,{} as TicketsService,{} as MailerService);
 const result=await service.review(user,requestId);
 assert.equal(result.ticket.custom_fields.memory,'32 GB');
 assert.equal(result.comments.length,1);
 assert.ok(queries.some(sql=>sql.includes('comment.is_internal=false')));
 assert.ok(queries.some(sql=>sql.includes("'equipment_approval_viewed'")));
});

test('unrelated users and former approvers cannot review the linked ticket',async()=>{
 for(const status of ['pending','approved']) {
  const db={query:async()=>({rows:[{id:requestId,ticket_id:requestId,status,requester_id:'another-user',approver_ids:status==='pending'?[]:[user.id]}]})} as unknown as DatabaseService;
  const service=new EquipmentController(db,{} as TicketsService,{} as MailerService);
  await assert.rejects(service.review(user,requestId),NotFoundException);
 }
});
