import { InboundMailboxService } from "./inbound-mailbox.service.js";
import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, NotFoundException, Param, Post, Query, StreamableFile } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import { randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { UserRepository } from "../auth/user.repository.js";
import { DatabaseService } from "../database/database.service.js";
import { AttachmentsService, type IncomingTicketFile } from "./attachments.service.js";
import { attachmentStorageDirectory, maxAttachmentBytes } from "./attachment.config.js";
import { TicketsService } from "./tickets.service.js";
import { parseAddComment, parseCreateTicket } from "./ticket.validation.js";

type StoredAttachment = { name: string; contentType: string; base64: string };
type Quarantined = { review_error: string | null; total: string; id: string; from_address: string; subject: string; body: string; attachments: StoredAttachment[]; status: string; received_at: Date };

@Controller("admin/inbound-mail")
export class InboundMailboxController {
  constructor(private readonly database: DatabaseService, private readonly users: UserRepository,
    private readonly tickets: TicketsService, private readonly attachments: AttachmentsService, private readonly mailbox:InboundMailboxService) {}

  @Post("test-connection")
  testConnection(@CurrentUser() user:AuthUser){this.authorize(user);return this.mailbox.testConnection();}

  @Post("catch-up")
  async catchUp(@CurrentUser() user:AuthUser,@Body() body:{from?:unknown;to?:unknown}){
    this.authorize(user);
    const valid=(v:unknown):v is string=>typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
    if(!valid(body?.from)||!valid(body?.to))throw new BadRequestException('Choose valid dates.');
    const from=new Date(body.from+'T00:00:00Z'),to=new Date(Date.parse(body.to+'T00:00:00Z')+86400000);
    if(to<=from||to.getTime()-from.getTime()>30*86400000||from.getTime()>Date.now()||Date.parse(body.to)>Date.now())
      throw new BadRequestException('Choose a range of up to 30 days ending today or earlier (UTC).');
    const result=await this.mailbox.catchUp(from,to);
    await this.database.query("INSERT INTO admin_audit_log(actor_id,event_key,entity_type,details) VALUES($1,'mailbox_catch_up','inbound_mail',$2::jsonb)",
      [user.id,JSON.stringify({from:body.from,to:body.to,ok:result.ok,added:result.added??0})]);
    return result;
  }

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query("page") rawPage = "1") {
    const page = Number(rawPage);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw new BadRequestException("Invalid page.");
    this.authorize(user);
    const result = await this.database.query<Quarantined>(`
      SELECT id,from_address,subject,body,review_error,count(*) OVER() AS total,
        (SELECT coalesce(jsonb_agg(file - 'base64' ORDER BY position), '[]'::jsonb)
         FROM jsonb_array_elements(attachments) WITH ORDINALITY AS files(file,position)) AS attachments,status,received_at FROM inbound_mail_quarantine
      WHERE status='pending' ORDER BY received_at DESC,id DESC LIMIT 25 OFFSET $1
    `, [(page - 1) * 25]);
    const state = await this.database.query<{ provider: string; status: string; checked_at: Date; message: string | null }>(
      "SELECT provider,status,checked_at,message FROM inbound_mail_poll_state WHERE id=1",
    );
    return {
      total: Number(result.rows[0]?.total ?? 0),
      messages: result.rows.map((row) => ({ reviewError: row.review_error, id: row.id, from: row.from_address, subject: row.subject, body: row.body,
        attachments: row.attachments.map((file) => ({ name: file.name, contentType: file.contentType })), receivedAt: row.received_at.toISOString() })),
      polling: state.rows[0] ? { ...state.rows[0], checkedAt: state.rows[0].checked_at.toISOString() } : null,
    };
  }

  @Get(":id/attachments/:index")
  @Header("X-Content-Type-Options", "nosniff")
  @Header("Cache-Control", "private, no-store")
  async attachment(@CurrentUser() user: AuthUser, @Param("id") rawId: string, @Param("index") rawIndex: string) {
    this.authorize(user);
    const id = parseId(rawId);
    if (!/^(0|[1-9]\d{0,2})$/.test(rawIndex)) throw new BadRequestException("Invalid attachment number.");
    const result = await this.database.query<{ attachments: StoredAttachment[]; status: string }>(
      "SELECT attachments,status FROM inbound_mail_quarantine WHERE id=$1", [id],
    );
    const item = result.rows[0]?.attachments[Number(rawIndex)];
    if (!result.rows[0] || result.rows[0].status !== "pending" || !item || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.base64)) {
      throw new NotFoundException("That incoming attachment is unavailable.");
    }
    const data = Buffer.from(item.base64, "base64");
    if (!data.length || data.length > maxAttachmentBytes) throw new NotFoundException("That incoming attachment is unavailable.");
    const safeInline = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain"]);
    const type = safeInline.has(item.contentType) ? item.contentType : "application/octet-stream";
    const disposition = safeInline.has(item.contentType) ? "inline" : "attachment";
    const asciiName = item.name.replace(/[^\x20-\x7e]|["\\/]/g, "_").slice(0, 120) || "attachment.bin";
    const encodedName = encodeURIComponent(item.name.slice(0, 200));
    return new StreamableFile(data, { type, length: data.length, disposition: `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodedName}` });
  }

  @Post(":id/reject")
  async reject(@CurrentUser() user: AuthUser, @Param("id") rawId: string) {
    this.authorize(user);
    const id = parseId(rawId);
    const changed = await this.database.query("UPDATE inbound_mail_quarantine SET status='rejected',subject='Reviewed message',body='',reviewed_at=now(),reviewed_by=$2,attachments='[]'::jsonb WHERE id=$1 AND status='pending' RETURNING id", [id, user.id]);
    if (!changed.rowCount) throw new NotFoundException("This message is no longer pending.");
    return { ok: true };
  }

  @Post(":id/accept")
  async accept(@CurrentUser() user: AuthUser, @Param("id") rawId: string, @Body() value: unknown) {
    this.authorize(user);
    const id = parseId(rawId);
    const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    if (Object.hasOwn(body, "ticketNumber") && typeof body.ticketNumber !== "string") throw new BadRequestException("Enter a valid ticket number or leave it blank.");
    const overrideNumber = typeof body.ticketNumber === "string" ? body.ticketNumber.trim().toUpperCase() : "";
    if (overrideNumber && !/^HD-[1-9]\d{0,18}$/.test(overrideNumber)) throw new BadRequestException("Enter a valid ticket number.");
    return this.database.transaction(async () => {
      const row = (await this.database.query<Quarantined>("SELECT * FROM inbound_mail_quarantine WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!row || row.status !== "pending") throw new NotFoundException("This message is no longer pending.");
      if (row.review_error) throw new BadRequestException(row.review_error);
      const sender = (await this.users.findCredentials(row.from_address))?.user;
      if (!sender) throw new BadRequestException("The sender needs an active HelpDesk account before this message can be accepted.");
      const reference = Object.hasOwn(body, "ticketNumber") ? overrideNumber : row.subject.match(/\bHD-[1-9]\d{0,18}\b/i)?.[0]?.toUpperCase() || "";
      if (!reference && !hasPermission(sender, "tickets.create")) throw new BadRequestException("The sender needs permission to create requests before this email can be accepted.");
      let ticketId: string | null = null;
      if (reference) {
        const number = reference.slice(3);
        if (BigInt(number) > 9223372036854775807n) throw new BadRequestException("Ticket number is too large.");
        ticketId = (await this.database.query<{ id: string }>("SELECT id FROM tickets WHERE ticket_number=$1::bigint", [number])).rows[0]?.id ?? null;
        if (!ticketId) throw new BadRequestException("The referenced ticket was not found. Clear the ticket number to create a new request.");
        await this.tickets.get(sender, "requester", ticketId);
      }
      if (!row.body.trim()) throw new BadRequestException("This email has no plain-text message to add to a ticket.");
      const saved = ticketId
        ? { comment: await this.tickets.addComment(sender, parseAddComment({ workspace: "requester", body: row.body, isInternal: false }), ticketId) }
        : { ticket: await this.tickets.create(sender, parseCreateTicket({ workspace: "requester", title: row.subject.replace(/\bHD-[1-9]\d{0,18}\b/ig, "").trim() || "Email request", description: row.body, categoryKey: "report_issue", priorityKey: "normal", customFields: {} })) };
      const destination = ticketId ?? ("ticket" in saved ? saved.ticket!.id : "");
      const tempFiles: IncomingTicketFile[] = [];
      try {
        for (const attachment of row.attachments) {
          const data = Buffer.from(attachment.base64, "base64");
          const path = join(attachmentStorageDirectory, ".tmp", randomUUID());
          await writeFile(path, data, { mode: 0o600, flag: "wx" });
          tempFiles.push({ path, originalname: attachment.name, mimetype: attachment.contentType, size: data.length });
        }
        if (tempFiles.length) await this.attachments.upload(sender, "requester", destination, "comment" in saved ? saved.comment!.id : null, tempFiles);
      } finally { await Promise.all(tempFiles.map((file) => unlink(file.path).catch(() => undefined))); }
      await this.database.query("UPDATE inbound_mail_quarantine SET status='accepted',subject='Reviewed message',body='',linked_ticket_id=$2,reviewed_at=now(),reviewed_by=$3,attachments='[]'::jsonb WHERE id=$1", [id, destination, user.id]);
      return { ticketId: destination, ticketNumber: reference || ("ticket" in saved ? `HD-${saved.ticket!.ticketNumber}` : "") };
    });
  }

  private authorize(user: AuthUser) {
    if (!hasPermission(user, "admin.settings")) throw new ForbiddenException("You cannot review incoming mail.");
  }
}

function parseId(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new BadRequestException("Invalid message ID.");
  return value;
}
