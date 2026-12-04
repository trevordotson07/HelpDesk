import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";
import type { SavedReplyInput } from "./saved-replies.validation.js";

interface SavedReplyRow {
  id: string;
  name: string;
  body: string;
  owner_id: string | null;
  visibility: "public" | "internal";
  created_at: Date | string;
  updated_at: Date | string;
}

export type SavedReplyVisibility = "public" | "internal";
export type SavedReplyScope = "organization" | "personal";

export interface SavedReply {
  id: string;
  name: string;
  body: string;
  visibility: SavedReplyVisibility;
  scope: SavedReplyScope;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class SavedRepliesService {
  constructor(private readonly database: DatabaseService) {}

  async list(user: AuthUser): Promise<{ replies: SavedReply[] }> {
    this.assertCanUseSavedReplies(user);
    const result = await this.database.query<SavedReplyRow>(`
      SELECT id, name, body, owner_id, visibility, created_at, updated_at
      FROM saved_replies
      WHERE (owner_id IS NULL OR owner_id = $1)
        AND (visibility = 'public' OR $2::boolean = true)
      ORDER BY (owner_id IS NOT NULL), visibility, lower(name), id
    `, [user.id, hasPermission(user, "tickets.internal_note")]);
    return { replies: result.rows.map(toSavedReply) };
  }

  async createShared(user: AuthUser, input: SavedReplyInput): Promise<{ reply: SavedReply }> {
    this.assertCanManageSavedReplies(user);
    this.assertCanUseVisibility(user, input.visibility);
    try {
      const result = await this.database.query<SavedReplyRow>(`
        INSERT INTO saved_replies (name, body, visibility, created_by)
        VALUES ($1, $2, $3, $4)
        RETURNING id, name, body, owner_id, visibility, created_at, updated_at
      `, [input.name, input.body, input.visibility, user.id]);
      return { reply: toSavedReply(result.rows[0]!) };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A saved reply with this name already exists.");
      throw error;
    }
  }

  async createPersonal(user: AuthUser, input: SavedReplyInput): Promise<{ reply: SavedReply }> {
    this.assertCanManagePersonalReplies(user);
    this.assertCanUseVisibility(user, input.visibility);
    try {
      const result = await this.database.query<SavedReplyRow>(`
        INSERT INTO saved_replies (name, body, visibility, created_by, owner_id)
        VALUES ($1, $2, $3, $4, $4)
        RETURNING id, name, body, owner_id, visibility, created_at, updated_at
      `, [input.name, input.body, input.visibility, user.id]);
      return { reply: toSavedReply(result.rows[0]!) };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A personal saved reply with this name already exists.");
      throw error;
    }
  }

  async updateShared(user: AuthUser, id: string, input: SavedReplyInput): Promise<{ reply: SavedReply }> {
    this.assertCanManageSavedReplies(user);
    this.assertCanUseVisibility(user, input.visibility);
    try {
      const result = await this.database.query<SavedReplyRow>(`
        UPDATE saved_replies
        SET name = $2, body = $3, visibility = $4, updated_at = now()
        WHERE id = $1 AND owner_id IS NULL
        RETURNING id, name, body, owner_id, visibility, created_at, updated_at
      `, [id, input.name, input.body, input.visibility]);
      const row = result.rows[0];
      if (!row) throw new NotFoundException("Saved reply not found.");
      return { reply: toSavedReply(row) };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A saved reply with this name already exists.");
      throw error;
    }
  }

  async updatePersonal(user: AuthUser, id: string, input: SavedReplyInput): Promise<{ reply: SavedReply }> {
    this.assertCanManagePersonalReplies(user);
    this.assertCanUseVisibility(user, input.visibility);
    try {
      const result = await this.database.query<SavedReplyRow>(`
        UPDATE saved_replies
        SET name = $2, body = $3, visibility = $4, updated_at = now()
        WHERE id = $1 AND owner_id = $5
        RETURNING id, name, body, owner_id, visibility, created_at, updated_at
      `, [id, input.name, input.body, input.visibility, user.id]);
      const row = result.rows[0];
      if (!row) throw new NotFoundException("Personal saved reply not found.");
      return { reply: toSavedReply(row) };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException("A personal saved reply with this name already exists.");
      throw error;
    }
  }

  async removeShared(user: AuthUser, id: string): Promise<{ deleted: true }> {
    this.assertCanManageSavedReplies(user);
    const result = await this.database.query("DELETE FROM saved_replies WHERE id = $1 AND owner_id IS NULL RETURNING id", [id]);
    if (!result.rowCount) throw new NotFoundException("Saved reply not found.");
    return { deleted: true };
  }

  async removePersonal(user: AuthUser, id: string): Promise<{ deleted: true }> {
    this.assertCanManagePersonalReplies(user);
    const result = await this.database.query("DELETE FROM saved_replies WHERE id = $1 AND owner_id = $2 RETURNING id", [id, user.id]);
    if (!result.rowCount) throw new NotFoundException("Personal saved reply not found.");
    return { deleted: true };
  }

  private assertCanUseSavedReplies(user: AuthUser): void {
    if (hasPermission(user, "admin.saved_replies")) return;
    if (!hasPermission(user, "tickets.reply") || (!hasPermission(user, "tickets.view_team") && !hasPermission(user, "tickets.view_all"))) {
      throw new ForbiddenException("Saved replies are available to staff who can reply to tickets.");
    }
  }

  private assertCanManageSavedReplies(user: AuthUser): void {
    if (!hasPermission(user, "admin.saved_replies")) {
      throw new ForbiddenException("You do not have permission to manage saved replies.");
    }
  }

  private assertCanManagePersonalReplies(user: AuthUser): void {
    if (!hasPermission(user, "tickets.reply") || (!hasPermission(user, "tickets.view_team") && !hasPermission(user, "tickets.view_all"))) {
      throw new ForbiddenException("Personal saved replies are available to staff who can reply to tickets.");
    }
  }

  private assertCanUseVisibility(user: AuthUser, visibility: SavedReplyVisibility): void {
    if (visibility === "internal" && !hasPermission(user, "tickets.internal_note")) {
      throw new ForbiddenException("Your account cannot create internal-note templates.");
    }
  }
}

function toSavedReply(row: SavedReplyRow): SavedReply {
  return {
    id: row.id,
    name: row.name,
    body: row.body,
    visibility: row.visibility,
    scope: row.owner_id ? "personal" : "organization",
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");
}
