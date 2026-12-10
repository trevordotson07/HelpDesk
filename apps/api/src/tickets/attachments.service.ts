import { DatabaseService } from "../database/database.service.js";
import { randomUUID } from "node:crypto";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional, type OnModuleInit } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { canUseWorkspace, hasPermission } from "../auth/permissions.js";
import { attachmentStorageDirectory, isAttachmentTypeAllowed, maxAttachmentBytes, maxAttachmentsPerUpload, safeContentType, safeOriginalName } from "./attachment.config.js";
import { TicketsRepository, type NewTicketAttachment } from "./tickets.repository.js";
import type { TicketAttachmentView, WorkspaceRole } from "./ticket.types.js";

export interface IncomingTicketFile {
  path: string;
  originalname: string;
  mimetype: string;
  size: number;
}

@Injectable()
export class AttachmentsService implements OnModuleInit {
  constructor(private readonly tickets: TicketsRepository, @Optional() private readonly database?: DatabaseService) {}

  async onModuleInit(): Promise<void> {
    await mkdir(attachmentStorageDirectory, { recursive: true, mode: 0o700 });
    await mkdir(join(attachmentStorageDirectory, ".tmp"), { recursive: true, mode: 0o700 });
  }

  async upload(
    user: AuthUser,
    workspace: WorkspaceRole,
    ticketId: string,
    commentId: string | null,
    files: IncomingTicketFile[] | undefined,
  ): Promise<TicketAttachmentView[]> {
    this.requireRole(user, workspace);
    if (workspace === "requester") {
      const isContributor = await this.tickets.isContributorFollower(user.id, ticketId);
      if ((!hasPermission(user, "tickets.upload") && !isContributor)
        || !await this.tickets.canWriteInRequesterWorkspace(user.id, ticketId)) {
        throw new ForbiddenException("You do not have permission to upload attachments in the requester workspace.");
      }
    } else if (!hasPermission(user, "tickets.upload")) {
      throw new ForbiddenException("You do not have permission to upload attachments.");
    }
    if (!files?.length) throw new BadRequestException("Choose at least one file to attach.");
    if (files.length > maxAttachmentsPerUpload) throw new BadRequestException(`Choose no more than ${maxAttachmentsPerUpload} files at a time.`);

    const prepared: NewTicketAttachment[] = [];
    const storedPaths: string[] = [];
    const temporaryPaths = files.map((file) => file.path).filter(Boolean);

    try {
      for (const file of files) {
        if (!file.path) throw new BadRequestException("An uploaded file could not be read.");
        const sourceInfo = await stat(file.path).catch(() => null);
        if (!sourceInfo?.isFile()) throw new BadRequestException("An uploaded file could not be read.");
        if (sourceInfo.size < 1) throw new BadRequestException("Empty files cannot be attached.");
        if (sourceInfo.size > maxAttachmentBytes) {
          throw new BadRequestException(`Each attachment must be ${maxAttachmentBytes} bytes or smaller.`);
        }

        const contentType = safeContentType(file.mimetype || "application/octet-stream");
        if (!isAttachmentTypeAllowed(contentType)) throw new BadRequestException(`Files of type ${contentType} are not allowed.`);

        const storageKey = randomUUID();
        const destination = join(attachmentStorageDirectory, storageKey);
        await rename(file.path, destination);
        storedPaths.push(destination);
        await this.database?.afterRollback(() => unlink(destination).catch(() => undefined));
        prepared.push({
          storageKey,
          originalName: safeOriginalName(file.originalname || basename(file.path)),
          contentType,
          sizeBytes: sourceInfo.size,
          commentId,
        });
      }

      return await this.tickets.saveAttachments(user, workspace, ticketId, commentId, prepared);
    } catch (error) {
      await Promise.all([...temporaryPaths, ...storedPaths].map((path) => unlink(path).catch(() => undefined)));
      throw error;
    }
  }

  async download(user: AuthUser, workspace: WorkspaceRole, ticketId: string, attachmentId: string): Promise<{
    path: string;
    attachment: TicketAttachmentView;
  }> {
    this.requireRole(user, workspace);
    const attachment = await this.tickets.findAttachmentForWorkspace(user, workspace, ticketId, attachmentId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attachment.storageKey)) {
      throw new NotFoundException("That attachment is unavailable.");
    }
    const path = resolve(attachmentStorageDirectory, attachment.storageKey);
    if (dirname(path) !== attachmentStorageDirectory) throw new NotFoundException("That attachment is unavailable.");
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new NotFoundException("That attachment is unavailable.");
    return { path, attachment };
  }

  private requireRole(user: AuthUser, workspace: WorkspaceRole): void {
    if (!canUseWorkspace(user, workspace)) {
      throw new ForbiddenException("The " + workspace + " workspace is not available to this account.");
    }
  }
}
