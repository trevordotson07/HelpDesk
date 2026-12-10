import { randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { AttachmentsService, type IncomingTicketFile } from "./attachments.service.js";
import { attachmentStorageDirectory, isAttachmentTypeAllowed, maxAttachmentBytes, maxAttachmentsPerUpload } from "./attachment.config.js";
import { BadRequestException, Body, Controller, Headers, Post, UnauthorizedException } from "@nestjs/common";
import { Public } from "@nestjs/authentication";
import { createHash, timingSafeEqual } from "node:crypto";
import { DatabaseService } from "../database/database.service.js";
import { UserRepository } from "../auth/user.repository.js";
import { TicketsService } from "./tickets.service.js";
import { parseAddComment, parseCreateTicket, parseTicketId, parseWorkspace } from "./ticket.validation.js";

export function validInboundAttachmentContent(value: string): boolean {
  if (!value.length || value.length > Math.ceil(maxAttachmentBytes / 3) * 4 || value.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}
@Public()
@Controller("integrations/inbound-email")
export class InboundMailController {
 constructor(private readonly db:DatabaseService,private readonly users:UserRepository,private readonly tickets:TicketsService,private readonly attachments:AttachmentsService) {}
 @Post()
 async receive(@Headers("authorization") auth:string|undefined,@Body() value:unknown) {
  const secret=process.env.INBOUND_EMAIL_SECRET;
  if(!secret || secret.length<32 || !auth || !timingSafeEqual(createHash("sha256").update(auth).digest(),createHash("sha256").update(`Bearer ${secret}`).digest())) throw new UnauthorizedException();
  if(!value || typeof value!=="object") throw new BadRequestException();
  const b=value as Record<string,unknown>;
  if(b.senderVerified!==true || typeof b.from!=="string" || typeof b.messageId!=="string" || b.messageId.length>512 || !b.messageId) throw new BadRequestException("A verified sender and message ID are required.");
  const sender=b.from.trim().toLowerCase();
  const credentials=await this.users.findCredentials(sender);
  const user=credentials?.user;
  if(!user) throw new UnauthorizedException("Sender must have an active HelpDesk account.");
  if(b.ticketId!==undefined && b.ticketNumber!==undefined)throw new BadRequestException("Choose either a ticket ID or ticket number.");
  let id=b.ticketId!==undefined ? parseTicketId(String(b.ticketId)) : null;
  if(b.ticketNumber!==undefined){
   const number=String(b.ticketNumber).replace(/^HD-/i,"");
   if(!/^[1-9]\d{0,18}$/.test(number)||BigInt(number)>9223372036854775807n)throw new BadRequestException("Enter a valid ticket number.");
   const ticket=await this.db.query<{id:string}>("SELECT id FROM tickets WHERE ticket_number=$1::bigint",[number]);
   if(!ticket.rows[0])throw new BadRequestException("The referenced ticket is unavailable.");
   id=ticket.rows[0].id;
  }
  const workspace=id ? parseWorkspace(b.workspace ?? "requester") : "requester";
  const input=id ? parseAddComment({workspace,body:b.text,isInternal:false}) : parseCreateTicket({workspace:"requester",title:b.subject,description:b.text,categoryKey:b.categoryKey,priorityKey:"normal",customFields:b.customFields ?? {}});
  const files:IncomingTicketFile[]=[];
  if(b.attachments!==undefined){if(!Array.isArray(b.attachments)||b.attachments.length>maxAttachmentsPerUpload)throw new BadRequestException("Invalid attachments.");
   for(const a of b.attachments){if(!a||typeof a!=="object"||typeof a.name!=="string"||typeof a.contentType!=="string"||typeof a.base64!=="string"||!isAttachmentTypeAllowed(a.contentType)||!validInboundAttachmentContent(a.base64))throw new BadRequestException("Invalid attachment.");const data=Buffer.from(a.base64,"base64");if(!data.length||data.length>maxAttachmentBytes)throw new BadRequestException("Attachment too large.");files.push({path:join(attachmentStorageDirectory,".tmp",randomUUID()),originalname:a.name,mimetype:a.contentType,size:data.length});}
  }
  return this.db.transaction(async () => {
  const receiptKey=createHash("sha256").update(JSON.stringify([sender,b.messageId])).digest("hex");
  const receipt=await this.db.query("INSERT INTO inbound_mail_receipts(message_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING message_id",[receiptKey]);
  if(!receipt.rowCount) return {duplicate:true};
  try { for(let i=0;i<files.length;i++)await writeFile(files[i]!.path,Buffer.from((b.attachments as Array<{base64:string}>)[i]!.base64,"base64"),{mode:0o600,flag:"wx"});
   const result=id ? {comment:await this.tickets.addComment(user,input as ReturnType<typeof parseAddComment>,id)} : {ticket:await this.tickets.create(user,input as ReturnType<typeof parseCreateTicket>)};
   const ticketId=id??("ticket" in result ? result.ticket!.id : "");
   if(files.length)await this.attachments.upload(user,workspace,ticketId,"comment" in result ? result.comment!.id : null,files);
   return result; }
  finally {await Promise.all(files.map(f=>unlink(f.path).catch(()=>undefined)));}
  });
 }
}
