import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { createReadStream } from "node:fs";
import { CurrentUser } from "@nestjs/authentication";
import type { AuthUser } from "../auth/auth.types.js";
import { safeContentType } from "./attachment.config.js";
import { AttachmentsService, type IncomingTicketFile } from "./attachments.service.js";
import { TicketAttachmentFilesInterceptor } from "./attachment-files.interceptor.js";
import { TicketsService } from "./tickets.service.js";
import { parseAddComment, parseBulkUpdateTicket, parseBulkUpdateTicketStatus, parseCreateTicket, parseReopenWorkspace, parseTicketFeedback, parseTicketId, parseTicketSearchQuery, parseUpdateTicketAssignment, parseUpdateTicketDetails, parseUpdateTicketFollowers, parseUpdateTicketStatus, parseWorkspace } from "./ticket.validation.js";

interface DownloadResponse {
  setHeader(name: string, value: string): void;
}

@Controller("tickets")
export class TicketsController {
  constructor(private readonly tickets: TicketsService, private readonly attachments: AttachmentsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query("workspace") workspace: string | undefined,
    @Query("offset") rawOffset?: string,
  ) {
    const selectedWorkspace = parseWorkspace(workspace ?? "requester");
    const offset = Number(rawOffset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException("Invalid queue offset.");
    const rows = await this.tickets.list(user, selectedWorkspace, 201, offset);
    return { tickets: rows.slice(0, 200), nextOffset: rows.length > 200 ? offset + 200 : null };
  }

  @Get("page")
  async page(@CurrentUser() user:AuthUser,@Query() query:Record<string,string|undefined>){
    const workspace=parseWorkspace(query.workspace??'requester');
    const limit=Number(query.limit??25), offset=Number(query.offset??0);
    if(![6,25,50,100].includes(limit)||!Number.isSafeInteger(offset)||offset<0||offset>10000000)throw new BadRequestException('Invalid page.');
    const split=(value?:string)=>{const parts=value?value.split(','):[];if(parts.length>100||parts.some(p=>p.length>100))throw new BadRequestException('Invalid filters.');return parts;};
    const teams=split(query.teams);
    if(teams.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))throw new BadRequestException('Invalid team filter.');
    return this.tickets.page(user,workspace,limit,offset,{priorities:split(query.priorities),statuses:split(query.statuses),teams,
      assignee:['me','unassigned'].includes(query.assignee??'')?query.assignee!:'any',
      scope:['mine','following','waiting'].includes(query.scope??'')?query.scope!:'all',overdue:query.overdue==='1'});
  }

  @Get("search")
  async search(
    @CurrentUser() user: AuthUser,
    @Query("workspace") workspace: string | undefined,
    @Query("q") query: string | undefined,
  ): Promise<{ tickets: Awaited<ReturnType<TicketsService["search"]>> }> {
    const selectedWorkspace = parseWorkspace(workspace ?? "requester");
    return { tickets: await this.tickets.search(user, selectedWorkspace, parseTicketSearchQuery(query)) };
  }

  @Get(":ticketId")
  async get(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Query("workspace") workspace: string | undefined,
  ) {
    const selectedWorkspace = parseWorkspace(workspace ?? "requester");
    return { ticket: await this.tickets.get(user, selectedWorkspace, parseTicketId(ticketId)) };
  }

  @Post()
  @HttpCode(201)
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return { ticket: await this.tickets.create(user, parseCreateTicket(body)) };
  }

  @Post(":ticketId/comments")
  @HttpCode(201)
  async addComment(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
  ) {
    const input = parseAddComment(body);
    return { comment: await this.tickets.addComment(user, input, parseTicketId(ticketId)) };
  }

  @Post(":ticketId/feedback")
  @HttpCode(201)
  async submitFeedback(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
  ) {
    return { feedback: await this.tickets.submitFeedback(user, parseTicketId(ticketId), parseTicketFeedback(body)) };
  }

  @Post(":ticketId/reopen")
  @HttpCode(200)
  async reopen(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
  ) {
    return { ticket: await this.tickets.reopen(user, parseReopenWorkspace(body), parseTicketId(ticketId)) };
  }

  @Get(":ticketId/assignment-options")
  async assignmentOptions(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Query("workspace") workspace: string | undefined,
  ) {
    const selectedWorkspace = parseWorkspace(workspace ?? "requester");
    return { options: await this.tickets.assignmentOptions(user, selectedWorkspace, parseTicketId(ticketId)) };
  }

  @Post(":ticketId/claim")
  @HttpCode(200)
  async claim(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body("workspace") workspace: string | undefined,
  ) {
    return { assignment: await this.tickets.claim(user, parseWorkspace(workspace), parseTicketId(ticketId)) };
  }

  @Patch(":ticketId/assignment")
  @HttpCode(200)
  async updateAssignment(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
  ) {
    const input = parseUpdateTicketAssignment(body);
    return { assignment: await this.tickets.updateAssignment(user, input, parseTicketId(ticketId)) };
  }

  @Patch("bulk/status")
  async updateBulkStatus(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.tickets.updateBulkStatus(user, parseBulkUpdateTicketStatus(body));
  }

  @Patch("bulk/update")
  async updateBulk(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.tickets.updateBulk(user, parseBulkUpdateTicket(body));
  }

  @Patch(":ticketId/details")
  async updateDetails(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
  ) {
    const input = parseUpdateTicketDetails(body);
    return { ticket: await this.tickets.updateDetails(user, input, parseTicketId(ticketId)) };
  }

  @Patch(":ticketId/status")
  async updateStatus(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
  ) {
    const input = parseUpdateTicketStatus(body);
    return { ticket: await this.tickets.updateStatus(user, input, parseTicketId(ticketId)) };
  }

  @Get(":ticketId/follower-options")
  async followerOptions(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Query("workspace") workspace: string | undefined,
  ) {
    const selectedWorkspace = parseWorkspace(workspace ?? "requester");
    return { options: await this.tickets.followerOptions(user, selectedWorkspace, parseTicketId(ticketId)) };
  }

  @Patch(":ticketId/followers")
  async updateFollowers(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body() body: unknown,
  ) {
    const input = parseUpdateTicketFollowers(body);
    return { ticket: await this.tickets.updateFollowers(user, input, parseTicketId(ticketId)) };
  }

  @Post(":ticketId/attachments")
  @HttpCode(201)
  @UseInterceptors(TicketAttachmentFilesInterceptor)
  async uploadAttachments(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Body("workspace") workspace: string | undefined,
    @Body("commentId") commentId: string | undefined,
    @UploadedFiles() files: IncomingTicketFile[] | undefined,
  ) {
    const selectedWorkspace = parseWorkspace(workspace);
    const selectedCommentId = commentId ? parseTicketId(commentId) : null;
    return {
      attachments: await this.attachments.upload(user, selectedWorkspace, parseTicketId(ticketId), selectedCommentId, files),
    };
  }

  @Get(":ticketId/attachments/:attachmentId")
  async downloadAttachment(
    @CurrentUser() user: AuthUser,
    @Param("ticketId") ticketId: string,
    @Param("attachmentId") attachmentId: string,
    @Query("workspace") workspace: string | undefined,
    @Query("preview") preview: string | undefined,
    @Res({ passthrough: true }) response: DownloadResponse,
  ): Promise<StreamableFile> {
    const selectedWorkspace = parseWorkspace(workspace ?? "requester");
    const attachment = await this.attachments.download(
      user,
      selectedWorkspace,
      parseTicketId(ticketId),
      parseTicketId(attachmentId),
    );
    const contentType = safeContentType(attachment.attachment.contentType);
    const canPreview = ["application/pdf", "image/gif", "image/jpeg", "image/png", "image/webp", "text/plain"].includes(contentType);
    const disposition = preview === "true" && canPreview ? "inline" : "attachment";
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    if (disposition === "inline") response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    return new StreamableFile(createReadStream(attachment.path), {
      type: contentType,
      length: attachment.attachment.sizeBytes,
      disposition: `${disposition}; filename="attachment"; filename*=UTF-8''${encodeURIComponent(attachment.attachment.originalName)}`,
    });
  }
}
