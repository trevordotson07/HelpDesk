import assert from "node:assert/strict";
import test from "node:test";
import { UnauthorizedException, BadRequestException } from "@nestjs/common";
import { InboundMailController, validInboundAttachmentContent } from "../src/tickets/inbound-mail.controller.js";
import { maxAttachmentBytes } from "../src/tickets/attachment.config.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { UserRepository } from "../src/auth/user.repository.js";
import type { TicketsService } from "../src/tickets/tickets.service.js";
import type { AttachmentsService } from "../src/tickets/attachments.service.js";
test("attachment validation handles the maximum size without recursion",()=>{
 const large=Buffer.alloc(maxAttachmentBytes,1).toString("base64");
 assert.equal(validInboundAttachmentContent(large),true);
 assert.equal(validInboundAttachmentContent("A".repeat(Math.ceil(maxAttachmentBytes / 3) * 4 + 4)),false);
 for(const invalid of ["", "A", "A===", "AA=A", "!!!!"]) assert.equal(validInboundAttachmentContent(invalid),false);
});
test("inbound mail rejects unauthenticated requests before looking up sender",async()=>{
 process.env.INBOUND_EMAIL_SECRET="a".repeat(40);
 let touched=false;
 const controller=new InboundMailController({} as DatabaseService,{findCredentials:async()=>{touched=true;}} as unknown as UserRepository,{} as TicketsService,{} as AttachmentsService);
 await assert.rejects(controller.receive("Bearer wrong",{from:"a@example.test"}),UnauthorizedException);
 assert.equal(touched,false);
 await assert.rejects(controller.receive(`Bearer ${process.env.INBOUND_EMAIL_SECRET}`,{from:"a@example.test",messageId:"1",senderVerified:false}),BadRequestException);
 assert.equal(touched,false);
});
test("duplicate mail does not create a second ticket",async()=>{
 process.env.INBOUND_EMAIL_SECRET="a".repeat(40);
 let created=false;
 const db={transaction:async(fn:()=>Promise<unknown>)=>fn(),query:async()=>({rowCount:0,rows:[]})};
 const users={findCredentials:async()=>({user:{id:"00000000-0000-4000-8000-000000000001"}})};
 const tickets={create:async()=>{created=true;}};
 const controller=new InboundMailController(db as unknown as DatabaseService,users as unknown as UserRepository,tickets as unknown as TicketsService,{} as AttachmentsService);
 assert.deepEqual(await controller.receive(`Bearer ${process.env.INBOUND_EMAIL_SECRET}`,{from:"a@example.test",messageId:"1",senderVerified:true,subject:"A valid subject",text:"A valid description for a ticket",categoryKey:"general"}),{duplicate:true});
 assert.equal(created,false);
});
test("new email tickets pass custom form fields through normal validation",async()=>{
 process.env.INBOUND_EMAIL_SECRET="a".repeat(40);
 const db={transaction:async(fn:()=>Promise<unknown>)=>fn(),query:async()=>({rowCount:1,rows:[{}]})};
 const users={findCredentials:async()=>({user:{id:"user"}})};
 let fields:unknown;
 const tickets={create:async(_user:unknown,input:{customFields:unknown})=>{fields=input.customFields;return {id:"ticket"};}};
 const controller=new InboundMailController(db as unknown as DatabaseService,users as unknown as UserRepository,tickets as unknown as TicketsService,{} as AttachmentsService);
 await controller.receive(`Bearer ${process.env.INBOUND_EMAIL_SECRET}`,{from:"a@example.test",messageId:"new",senderVerified:true,subject:"Laptop request",text:"Need a replacement laptop",categoryKey:"equipment_request",customFields:{itemName:"Laptop",quantity:1,businessReason:"Work"}});
 assert.deepEqual(fields,{itemName:"Laptop",quantity:1,businessReason:"Work"});
});
test("ticket numbers route replies through normal ticket permissions",async()=>{
 process.env.INBOUND_EMAIL_SECRET="a".repeat(40);
 const user={id:"00000000-0000-4000-8000-000000000001"};
 const ticketId="00000000-0000-4000-8000-000000000002";
 const receipts:string[]=[];
 let reply:unknown;
 const db={transaction:async(fn:()=>Promise<unknown>)=>fn(),query:async(sql:string,args:string[])=>{
  if(sql.includes("SELECT id FROM tickets")){assert.deepEqual(args,["123"]);return {rows:[{id:ticketId}],rowCount:1};}
  receipts.push(args[0]!);return {rows:[{}],rowCount:1};
 }};
 const users={findCredentials:async()=>({user})};
 const tickets={addComment:async(...args:unknown[])=>{reply=args;return {id:"comment"};}};
 const controller=new InboundMailController(db as unknown as DatabaseService,users as unknown as UserRepository,tickets as unknown as TicketsService,{} as AttachmentsService);
 const message={from:"A@example.test",messageId:"same-id",senderVerified:true,ticketNumber:"HD-123",text:"A public reply"};
 await controller.receive(`Bearer ${process.env.INBOUND_EMAIL_SECRET}`,message);
 assert.deepEqual(reply,[user,{workspace:"requester",body:"A public reply",isInternal:false},ticketId]);
 await controller.receive(`Bearer ${process.env.INBOUND_EMAIL_SECRET}`,{...message,from:"b@example.test"});
 assert.notEqual(receipts[0],receipts[1]);
 assert.notEqual(receipts[0],message.messageId);
});
test("invalid, missing and ambiguous ticket references do not create tickets",async()=>{
 process.env.INBOUND_EMAIL_SECRET="a".repeat(40);
 let created=false;
 const db={query:async()=>({rows:[],rowCount:0})};
 const users={findCredentials:async()=>({user:{id:"user"}})};
 const controller=new InboundMailController(db as unknown as DatabaseService,users as unknown as UserRepository,{create:async()=>{created=true;}} as unknown as TicketsService,{} as AttachmentsService);
 const base={from:"a@example.test",messageId:"id",senderVerified:true,text:"A public reply"};
 for(const ticketNumber of ["0","12x","9223372036854775808","HD-123"]) await assert.rejects(controller.receive(`Bearer ${process.env.INBOUND_EMAIL_SECRET}`,{...base,ticketNumber}),BadRequestException);
 await assert.rejects(controller.receive(`Bearer ${process.env.INBOUND_EMAIL_SECRET}`,{...base,ticketNumber:"1",ticketId:"00000000-0000-4000-8000-000000000002"}),BadRequestException);
 assert.equal(created,false);
});
