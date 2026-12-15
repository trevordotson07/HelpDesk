import type { AuthUser } from "../auth/auth.types.js";

export type WorkspaceRole = "requester" | "agent" | "admin";

export interface CreateTicketInput {
  workspace: WorkspaceRole;
  title: string;
  description: string;
  categoryKey: string;
  priorityKey: string;
  customFields: Record<string, string | number>;
}

export interface UpdateTicketDetailsInput extends CreateTicketInput {
  reason?: string;
}

export interface UpdateTicketStatusInput {
  workspace: WorkspaceRole;
  statusKey: "new" | "in_progress" | "waiting_on_requester" | "resolved" | "cancelled";
}

export interface BulkUpdateTicketStatusInput extends UpdateTicketStatusInput {
  ticketIds: string[];
}

export interface BulkUpdateTicketInput {
  workspace: WorkspaceRole;
  ticketIds: string[];
  action: "status" | "priority" | "assignment";
  statusKey?: UpdateTicketStatusInput["statusKey"];
  priorityKey?: string;
  teamId?: string;
  primaryAssigneeId?: string | null;
}

export type TicketFollowerAccessLevel = "view_only" | "contributor";

export interface UpdateTicketFollowersInput {
  workspace: WorkspaceRole;
  followers: Array<{ userId: string; accessLevel: TicketFollowerAccessLevel }>;
}

export interface AddCommentInput {
  workspace: WorkspaceRole;
  body: string;
  isInternal: boolean;
}

export interface UpdateTicketAssignmentInput {
  workspace: WorkspaceRole;
  teamId: string;
  primaryAssigneeId: string | null;
  coAssigneeIds: string[];
  keepPreviousPrimaryAsCoAssignee: boolean;
}

export interface TicketAssigneeView {
  id: string;
  displayName: string;
}

export interface TicketAssignmentOptions {
  teams: Array<{ id: string; key: string; name: string }>;
  agents: Array<TicketAssigneeView & { teamIds: string[]; openTicketCount: number }>;
}

export interface TicketFollowerView {
  userId: string;
  displayName: string;
  accessLevel: TicketFollowerAccessLevel;
}

export interface TicketFollowerOptions {
  requesters: TicketAssigneeView[];
}

export interface TicketAssignmentView {
  teamId: string;
  teamName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  coAssignees: TicketAssigneeView[];
}

export interface TicketCommentView {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
  originTicketNumber?: string | null;
}

export interface TicketAttachmentView {
  id: string;
  commentId: string | null;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  originTicketNumber?: string | null;
}

export interface TicketActivityView {
  id: string;
  actorName: string;
  eventKey: string;
  details: Record<string, unknown>;
  reason: string | null;
  createdAt: string;
  originTicketNumber?: string | null;
}

export interface TicketSatisfactionFeedback {
  rating: number;
  comment: string | null;
  createdAt: string;
}

export interface SubmitTicketFeedbackInput {
  rating: number;
  comment: string | null;
}

export interface TicketDetail extends TicketView {
  comments: TicketCommentView[];
  attachments: TicketAttachmentView[];
  activity: TicketActivityView[];
  coAssignees: TicketAssigneeView[];
  followers: TicketFollowerView[];
  viewerFollowerAccessLevel: TicketFollowerAccessLevel | null;
  satisfactionEnabled: boolean;
  feedbackSubmitted: boolean;
  satisfactionFeedback: TicketSatisfactionFeedback | null;
}

export interface TicketView {
  id: string;
  ticketNumber: string;
  title: string;
  description: string;
  requesterId: string;
  requesterName: string;
  categoryKey: string;
  categoryName: string;
  priorityKey: string;
  priorityName: string;
  statusKey: string;
  statusName: string;
  statusGroup: string;
  teamKey: string;
  teamId: string;
  teamName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  isPrimaryAssignee: boolean;
  isFollowing: boolean;
  isCoAssignee: boolean;
  customFields: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}
