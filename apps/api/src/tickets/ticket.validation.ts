import { BadRequestException } from "@nestjs/common";
import type { AddCommentInput, BulkUpdateTicketInput, BulkUpdateTicketStatusInput, CreateTicketInput, TicketFollowerAccessLevel, UpdateTicketAssignmentInput, UpdateTicketDetailsInput, UpdateTicketFollowersInput, UpdateTicketStatusInput, WorkspaceRole } from "./ticket.types.js";

const workspaceRoles = new Set<WorkspaceRole>(["requester", "agent", "admin"]);
const staffStatusKeys = new Set(["new", "in_progress", "waiting_on_requester", "resolved", "cancelled"]);
const followerAccessLevels = new Set<TicketFollowerAccessLevel>(["view_only", "contributor"]);

export function parseWorkspace(value: unknown): WorkspaceRole {
  if (typeof value !== "string" || !workspaceRoles.has(value as WorkspaceRole)) {
    throw new BadRequestException("Choose a valid workspace.");
  }
  return value as WorkspaceRole;
}

export function parseTicketSearchQuery(value: unknown): string {
  if (typeof value !== "string") throw new BadRequestException("Enter at least two characters to search tickets.");
  const query = value.trim().replace(/\s+/g, " ");
  if (query.length < 2 || query.length > 100) {
    throw new BadRequestException("Ticket searches must be between 2 and 100 characters.");
  }
  return query;
}

export function parseBulkUpdateTicketStatus(body: unknown): BulkUpdateTicketStatusInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException("A bulk ticket update is required.");
  const record = body as Record<string, unknown>;
  const workspace = parseWorkspace(record.workspace);
  if (!Array.isArray(record.ticketIds) || record.ticketIds.length === 0 || record.ticketIds.length > 200) {
    throw new BadRequestException("Select between 1 and 200 tickets to update.");
  }
  const ticketIds = record.ticketIds.map(parseTicketId);
  if (new Set(ticketIds).size !== ticketIds.length) throw new BadRequestException("A ticket can only be selected once.");
  if (typeof record.statusKey !== "string" || !staffStatusKeys.has(record.statusKey)) {
    throw new BadRequestException("Choose a valid ticket status.");
  }
  return { workspace, ticketIds, statusKey: record.statusKey as UpdateTicketStatusInput["statusKey"] };
}

export function parseBulkUpdateTicket(body: unknown): BulkUpdateTicketInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException("A bulk ticket update is required.");
  const record = body as Record<string, unknown>;
  const workspace = parseWorkspace(record.workspace);
  if (!Array.isArray(record.ticketIds) || record.ticketIds.length === 0 || record.ticketIds.length > 200) throw new BadRequestException("Select between 1 and 200 tickets to update.");
  const ticketIds = record.ticketIds.map(parseTicketId);
  if (new Set(ticketIds).size !== ticketIds.length) throw new BadRequestException("A ticket can only be selected once.");
  if (record.action === "status") {
    if (typeof record.statusKey !== "string" || !staffStatusKeys.has(record.statusKey)) throw new BadRequestException("Choose a valid ticket status.");
    return { workspace, ticketIds, action: "status", statusKey: record.statusKey as UpdateTicketStatusInput["statusKey"] };
  }
  if (record.action === "priority") {
    if (typeof record.priorityKey !== "string" || !["low", "normal", "high", "urgent"].includes(record.priorityKey)) throw new BadRequestException("Choose a valid ticket priority.");
    return { workspace, ticketIds, action: "priority", priorityKey: record.priorityKey };
  }
  if (record.action === "assignment") {
    return {
      workspace, ticketIds, action: "assignment", teamId: parseUuid(record.teamId, "team"),
      primaryAssigneeId: record.primaryAssigneeId === null ? null : parseUuid(record.primaryAssigneeId, "assignee"),
    };
  }
  throw new BadRequestException("Choose a supported bulk action.");
}

export function parseCreateTicket(body: unknown): CreateTicketInput {
  if (!body || typeof body !== "object") throw new BadRequestException("A ticket form is required.");
  const record = body as Record<string, unknown>;
  const workspace = parseWorkspace(record.workspace);
  const title = typeof record.title === "string" ? record.title.trim() : "";
  const description = typeof record.description === "string" ? record.description.trim() : "";
  const categoryKey = typeof record.categoryKey === "string" ? record.categoryKey.trim() : "";
  const priorityKey = typeof record.priorityKey === "string" ? record.priorityKey.trim() : "";

  if (!title || title.length > 120) throw new BadRequestException("Title is required and must be 120 characters or fewer.");
  if (!description || description.length > 10_000) throw new BadRequestException("Details are required and must be 10,000 characters or fewer.");
  if (!/^[a-z0-9_]{1,40}$/.test(categoryKey)) throw new BadRequestException("Choose a valid ticket category.");
  if (!/^[a-z0-9_]{1,40}$/.test(priorityKey)) throw new BadRequestException("Choose a valid priority.");

  const fieldsValue = record.customFields;
  if (fieldsValue !== undefined && (!fieldsValue || typeof fieldsValue !== "object" || Array.isArray(fieldsValue))) {
    throw new BadRequestException("Ticket fields must be an object.");
  }
  const fields = fieldsValue && typeof fieldsValue === "object" && !Array.isArray(fieldsValue)
    ? fieldsValue as Record<string, unknown>
    : {};
  if (Object.keys(fields).length > 20) throw new BadRequestException("A ticket form can include up to 20 custom fields.");
  const customFields: Record<string, string | number> = {};
  for (const [key, fieldValue] of Object.entries(fields)) {
    if (!/^[a-z][A-Za-z0-9_]{0,39}$/.test(key)) throw new BadRequestException("Ticket field keys are invalid.");
    if (typeof fieldValue !== "string" && typeof fieldValue !== "number") {
      throw new BadRequestException("Ticket field values must be text or numbers.");
    }
    if (typeof fieldValue === "string" && fieldValue.length > 10_000) {
      throw new BadRequestException("Ticket field values must be 10,000 characters or fewer.");
    }
    if (typeof fieldValue === "number" && !Number.isFinite(fieldValue)) {
      throw new BadRequestException("Ticket field values must be valid numbers.");
    }
    customFields[key] = fieldValue;
  }

  return { workspace, title, description, categoryKey, priorityKey, customFields };
}

export function parseTicketId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new BadRequestException("Choose a valid ticket.");
  }
  return value;
}

export function parseAddComment(body: unknown): AddCommentInput {
  if (!body || typeof body !== "object") throw new BadRequestException("A reply is required.");
  const record = body as Record<string, unknown>;
  const workspace = parseWorkspace(record.workspace);
  const comment = typeof record.body === "string" ? record.body.trim() : "";
  if (!comment || comment.length > 10_000) throw new BadRequestException("Reply text is required and must be 10,000 characters or fewer.");
  if (record.isInternal !== undefined && typeof record.isInternal !== "boolean") {
    throw new BadRequestException("Choose whether this is an internal note.");
  }
  return { workspace, body: comment, isInternal: record.isInternal === true };
}

export function parseTicketFeedback(body: unknown): { rating: number; comment: string | null } {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException("A rating is required.");
  const record = body as Record<string, unknown>;
  if (typeof record.rating !== "number" || !Number.isInteger(record.rating) || record.rating < 1 || record.rating > 5) {
    throw new BadRequestException("Choose a rating from 1 to 5.");
  }
  const comment = record.comment === undefined || record.comment === null ? "" : record.comment;
  if (typeof comment !== "string" || comment.length > 1_000) {
    throw new BadRequestException("Comments must be 1,000 characters or fewer.");
  }
  return { rating: record.rating, comment: comment.trim() || null };
}

export function parseReopenWorkspace(body: unknown): WorkspaceRole {
  if (!body || typeof body !== "object") throw new BadRequestException("Choose a valid workspace.");
  return parseWorkspace((body as Record<string, unknown>).workspace);
}

export function parseUpdateTicketAssignment(body: unknown): UpdateTicketAssignmentInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Assignment details are required.");
  }
  const record = body as Record<string, unknown>;
  const workspace = parseWorkspace(record.workspace);
  const teamId = parseUuid(record.teamId, "team");
  if (!("primaryAssigneeId" in record)) {
    throw new BadRequestException("Choose a primary assignee or leave the ticket unassigned.");
  }
  const primaryAssigneeId = record.primaryAssigneeId === null
    ? null
    : parseUuid(record.primaryAssigneeId, "primary assignee");
  if (!Array.isArray(record.coAssigneeIds) || record.coAssigneeIds.length > 20) {
    throw new BadRequestException("Choose no more than 20 co-assignees.");
  }
  const coAssigneeIds = record.coAssigneeIds.map((id) => parseUuid(id, "co-assignee"));
  if (new Set(coAssigneeIds).size !== coAssigneeIds.length) {
    throw new BadRequestException("A co-assignee can only be selected once.");
  }
  if (primaryAssigneeId && coAssigneeIds.includes(primaryAssigneeId)) {
    throw new BadRequestException("The primary assignee cannot also be a co-assignee.");
  }
  if (record.keepPreviousPrimaryAsCoAssignee !== undefined && typeof record.keepPreviousPrimaryAsCoAssignee !== "boolean") {
    throw new BadRequestException("Choose whether to keep the previous primary assignee as a co-assignee.");
  }
  return {
    workspace,
    teamId,
    primaryAssigneeId,
    coAssigneeIds,
    keepPreviousPrimaryAsCoAssignee: record.keepPreviousPrimaryAsCoAssignee === true,
  };
}

export function parseUpdateTicketDetails(body: unknown): UpdateTicketDetailsInput {
  const ticket = parseCreateTicket(body);
  const record = body as Record<string, unknown>;
  const reason = optionalString(record.reason, "Edit reason", 500);
  return { ...ticket, reason };
}

export function parseUpdateTicketStatus(body: unknown): UpdateTicketStatusInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("A status update is required.");
  }
  const record = body as Record<string, unknown>;
  const workspace = parseWorkspace(record.workspace);
  if (typeof record.statusKey !== "string" || !staffStatusKeys.has(record.statusKey)) {
    throw new BadRequestException("Choose a valid ticket status.");
  }
  return { workspace, statusKey: record.statusKey as UpdateTicketStatusInput["statusKey"] };
}

export function parseUpdateTicketFollowers(body: unknown): UpdateTicketFollowersInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Follower details are required.");
  }
  const record = body as Record<string, unknown>;
  const workspace = parseWorkspace(record.workspace);
  if (!Array.isArray(record.followers) || record.followers.length > 50) {
    throw new BadRequestException("Choose no more than 50 ticket followers.");
  }
  const followers = record.followers.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new BadRequestException("Each follower must include an account and access level.");
    }
    const follower = value as Record<string, unknown>;
    const userId = parseUuid(follower.userId, "follower");
    if (typeof follower.accessLevel !== "string" || !followerAccessLevels.has(follower.accessLevel as TicketFollowerAccessLevel)) {
      throw new BadRequestException("Choose View-Only or Contributor access for each follower.");
    }
    return { userId, accessLevel: follower.accessLevel as TicketFollowerAccessLevel };
  });
  if (new Set(followers.map((follower) => follower.userId)).size !== followers.length) {
    throw new BadRequestException("A person can only be added to a ticket once.");
  }
  return { workspace, followers };
}

function optionalString(value: unknown, label: string, maxLength: number): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new BadRequestException(`${label} must be text.`);
  const normalized = value.trim();
  if (normalized.length > maxLength) throw new BadRequestException(`${label} must be ${maxLength} characters or fewer.`);
  return normalized || undefined;
}

function parseUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new BadRequestException("Choose a valid " + label + ".");
  }
  return value;
}
