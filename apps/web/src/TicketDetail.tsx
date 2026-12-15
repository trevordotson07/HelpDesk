import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { ArrowLeft, ArrowRightLeft, Check, Clock3, Eye, LockKeyhole, MessageSquareText, Paperclip, Pencil, RotateCcw, Send, Star, UserRoundPlus, Users, X } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";
import { FormFieldInputs } from "./FormFieldInputs.js";
import { labelForTicketField, ticketFieldValuesToPayload, visibleTicketFieldValues, visibleTicketFormFields, type TicketFormCategory } from "./ticket-forms.js";

export type TicketSummary = {
  id: string;
  apiId?: string;
  subject: string;
  description?: string;
  requester: string;
  requesterId?: string;
  initials: string;
  team: string;
  teamId?: string;
  priority: "Urgent" | "High" | "Normal" | "Low";
  status: "New" | "In progress" | "Waiting on requester" | "Resolved" | "Closed" | "Cancelled";
  statusKey?: string;
  updated: string;
  assignee: string | null;
  assigneeId?: string | null;
  isPrimaryAssignee?: boolean;
  category: string;
  categoryKey?: string;
  priorityKey?: string;
  createdAt?: string;
  customFields?: Record<string, unknown>;
  attachmentName?: string;
};

type Workspace = "Requester" | "Agent" | "Admin";

type TicketComment = {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
  originTicketNumber?: string | null;
};

type SavedReply = { id: string; name: string; body: string; visibility: "public" | "internal"; scope: "organization" | "personal" };

type TicketAttachment = {
  id: string;
  commentId: string | null;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  originTicketNumber?: string | null;
};

type TicketActivity = {
  id: string;
  actorName: string;
  eventKey: string;
  details: Record<string, unknown>;
  reason: string | null;
  createdAt: string;
  originTicketNumber?: string | null;
};

type DetailPayload = {
  ticket: TicketSummary & {
    title?: string;
    teamId?: string;
    teamName?: string;
    categoryName?: string;
    assigneeId?: string | null;
    assigneeName?: string | null;
    priorityName?: string;
    statusName?: string;
    comments: TicketComment[];
    attachments: TicketAttachment[];
    activity?: TicketActivity[];
    coAssignees?: TicketAssignee[];
    followers?: TicketFollower[];
    viewerFollowerAccessLevel?: "view_only" | "contributor" | null;
    satisfactionEnabled?: boolean;
    feedbackSubmitted?: boolean;
    satisfactionFeedback?: { rating: number; comment: string | null; createdAt: string } | null;
  };
};

type TicketAssignee = { id: string; displayName: string };
type TicketFollower = { userId: string; displayName: string; accessLevel: "view_only" | "contributor" };
type AssignmentOptions = {
  teams: Array<{ id: string; key: string; name: string }>;
  agents: Array<TicketAssignee & { teamIds: string[]; openTicketCount: number }>;
};
type FollowerOptions = { requesters: TicketAssignee[] };
type TicketAssignment = {
  teamId: string;
  teamName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  coAssignees: TicketAssignee[];
};

function formatDate(value?: string): string {
  if (!value) return "Recently created";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently created";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function commentDate(value: string): string {
  return formatDate(value);
}

function initialsFor(name: string): string {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function statusKeyForLabel(status: TicketSummary["status"]): string {
  if (status === "In progress") return "in_progress";
  if (status === "Waiting on requester") return "waiting_on_requester";
  return status.toLowerCase();
}

function formatFileSize(size: number): string {
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + " KB";
  return (size / (1024 * 1024)).toFixed(1) + " MB";
}

function statusNameFromKey(value: unknown): string {
  if (value === "in_progress") return "In progress";
  if (value === "waiting_on_requester") return "Waiting on requester";
  if (value === "resolved") return "Resolved";
  if (value === "closed") return "Closed";
  if (value === "cancelled") return "Cancelled";
  return "New";
}

function activityTitle(event: TicketActivity): string {
  if (event.eventKey === "equipment_status_changed") return `Equipment ${String(event.details.to ?? "updated")}`;
  if (event.eventKey === "ticket_created") return "Ticket created";
  if (event.eventKey === "merged_from") {
    const sourceTitle = typeof event.details.sourceTitle === "string" ? ` · ${event.details.sourceTitle}` : "";
    return `Merged from HD-${String(event.details.sourceTicketNumber ?? "another ticket")}${sourceTitle}`;
  }
  if (event.eventKey === "merged_into") return `Merged into HD-${String(event.details.targetTicketNumber ?? "another ticket")}`;
  if (event.eventKey === "ticket_claimed") return "Ticket claimed";
  if (event.eventKey === "ticket_assignment_changed") return "Assignment updated";
  if (event.eventKey === "ticket_details_changed") {
    const changes = event.details.changes && typeof event.details.changes === "object"
      ? Object.keys(event.details.changes as Record<string, unknown>)
      : [];
    const names: Record<string, string> = { customFields: "request fields", category: "category", priority: "priority", title: "title", description: "description" };
    const changed = changes.map((key) => names[key] ?? key);
    return changed.length ? `Ticket details updated: ${changed.join(", ")}` : "Ticket details updated";
  }
  if (event.eventKey === "ticket_status_changed") {
    return `Status changed from ${statusNameFromKey(event.details.from)} to ${statusNameFromKey(event.details.to)}`;
  }
  if (event.eventKey === "ticket_reopened") return "Ticket reopened";
  if (event.eventKey === "ticket_auto_closed") return `Ticket automatically closed after ${statusNameFromKey(event.details.from)}`;
  if (event.eventKey === "ticket_followers_changed") return "Ticket follower access updated";
  if (event.eventKey === "reply_added") return "Public reply added";
  if (event.eventKey === "internal_note_added") return "Internal note added";
  if (event.eventKey === "attachment_added") {
    const count = typeof event.details.count === "number" ? event.details.count : 1;
    return `${count} attachment${count === 1 ? "" : "s"} added`;
  }
  return "Ticket updated";
}

function AttachmentLinks({ attachments, ticketId, workspace, onPreview }: {
  attachments: TicketAttachment[];
  ticketId?: string;
  workspace: Workspace;
  onPreview: (attachment: TicketAttachment, trigger: HTMLButtonElement) => void;
}) {
  if (attachments.length === 0) return null;
  return <ul className="ticket-attachments">
    {attachments.map((attachment) => <li key={attachment.id}>
      {ticketId ? <div className="ticket-attachment-item">
        <a href={"/api/tickets/" + encodeURIComponent(ticketId) + "/attachments/" + encodeURIComponent(attachment.id) + "?workspace=" + workspace.toLowerCase()} download={attachment.originalName}>
          <Paperclip size={13} /><span>{attachment.originalName}</span><small>{formatFileSize(attachment.sizeBytes)}</small>
        </a>
        {attachment.originTicketNumber && <small>From HD-{attachment.originTicketNumber}</small>}
        {["application/pdf", "image/gif", "image/jpeg", "image/png", "image/webp", "text/plain"].includes(attachment.contentType) && <button type="button" className="ticket-attachment-preview" onClick={(event) => onPreview(attachment, event.currentTarget)} aria-label={`Preview ${attachment.originalName}`}><Eye size={13} />Preview</button>}
      </div> : <span className="ticket-attachment-local"><Paperclip size={13} /><span>{attachment.originalName}</span><small>{formatFileSize(attachment.sizeBytes)}</small></span>}
    </li>)}
  </ul>;
}

function AttachmentPreview({ attachment, ticketId, workspace, onClose, returnFocusRef }: {
  attachment: TicketAttachment;
  ticketId: string;
  workspace: Workspace;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const url = `/api/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachment.id)}?workspace=${workspace.toLowerCase()}&preview=true`;
  useEffect(() => {
    closeButton.current?.focus();
    const inerted: HTMLElement[] = [];
    let current = dialog.current;
    while (current?.parentElement && current.parentElement !== document.body) {
      for (const sibling of Array.from(current.parentElement.children)) {
        if (sibling !== current && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          inerted.push(sibling);
        }
      }
      current = current.parentElement;
    }
    const containFocus = (event: KeyboardEvent) => {
      if (event.key === "Escape") { onCloseRef.current(); return; }
      if (event.key !== "Tab") return;
      const focusable = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], iframe, [tabindex]:not([tabindex="-1"])') ?? [])];
      if (!focusable.length) { event.preventDefault(); closeButton.current?.focus(); return; }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && (document.activeElement === first || !dialog.current?.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.current?.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", containFocus);
    return () => {
      document.removeEventListener("keydown", containFocus);
      inerted.forEach((element) => { element.inert = false; });
      returnFocusRef.current?.focus();
    };
  }, [attachment.id, returnFocusRef]);
  return <div className="modal-backdrop attachment-preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} className="request-modal attachment-preview-modal" role="dialog" aria-modal="true" aria-labelledby="attachment-preview-title">
      <header className="modal-header"><div><span className="modal-kicker">ATTACHMENT PREVIEW</span><h2 id="attachment-preview-title">{attachment.originalName}</h2><p>{formatFileSize(attachment.sizeBytes)} · {attachment.contentType}</p></div><button ref={closeButton} type="button" className="icon-button modal-close" onClick={onClose} aria-label="Close attachment preview"><X size={18} /></button></header>
      <div className="attachment-preview-content">
        {attachment.contentType.startsWith("image/")
          ? <img src={url} alt={attachment.originalName} />
          : <iframe title={`Preview of ${attachment.originalName}`} src={url} />}
      </div>
      <footer className="attachment-preview-footer"><span>Preview is available for images, PDF, and plain text files.</span><a className="secondary-button" href={`/api/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachment.id)}?workspace=${workspace.toLowerCase()}`} download={attachment.originalName}>Download file</a></footer>
    </section>
  </div>;
}

export function TicketDetail({
  ticket,
  workspace,
  isAuthenticated,
  permissions,
  userId,
  userName,
  onBack,
  onUpdated,
  onNewRequest,
  attachmentNotice,
  formCategories,
}: {
  ticket: TicketSummary;
  workspace: Workspace;
  isAuthenticated: boolean;
  permissions: string[];
  userId: string;
  userName: string;
  onBack: () => void;
  onUpdated: (updates?: Partial<Pick<TicketSummary, "status" | "statusKey" | "assignee" | "team" | "teamId" | "assigneeId" | "isPrimaryAssignee" | "subject" | "description" | "category" | "categoryKey" | "priority" | "priorityKey" | "customFields">>) => void;
  onNewRequest: () => void;
  attachmentNotice?: string;
  formCategories: TicketFormCategory[];
}) {
  const [comments, setComments] = useState<TicketComment[]>([]);
  const [attachments, setAttachments] = useState<TicketAttachment[]>([]);
  const [previewAttachment, setPreviewAttachment] = useState<TicketAttachment | null>(null);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  function openAttachmentPreview(attachment: TicketAttachment, trigger: HTMLButtonElement) {
    previewTrigger.current = trigger;
    setPreviewAttachment(attachment);
  }
  const [activity, setActivity] = useState<TicketActivity[]>([]);
  const [relatedTickets, setRelatedTickets] = useState<Array<{ id: string; ticketNumber: string; title: string }>>([]);
  const [relatedNumber, setRelatedNumber] = useState("");
  const [relatedError, setRelatedError] = useState("");
  const [relatedBusy, setRelatedBusy] = useState(false);
  const [mergeNumber, setMergeNumber] = useState("");
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergePreview, setMergePreview] = useState<{source:{number:string;title:string};target:{number:string;title:string};counts:{comments:number;attachments:number;activity:number}}|null>(null);
  useEffect(() => {
    if (!ticket.apiId || !isAuthenticated) return;
    const controller = new AbortController();
    void fetch(`/api/tickets/${ticket.apiId}/relations?workspace=${workspace.toLowerCase()}`, { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ related: typeof relatedTickets }> : { related: [] })
      .then((result) => { if (!controller.signal.aborted) setRelatedTickets(result.related); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [ticket.apiId, workspace, isAuthenticated]);
  async function linkRelated(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ticket.apiId) return;
    setRelatedBusy(true); setRelatedError("");
    try {
      const response = await fetch(`/api/tickets/${ticket.apiId}/relations`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: workspace.toLowerCase(), ticketNumber: relatedNumber.trim().toUpperCase() }) });
      if (!response.ok) throw new Error("The related ticket could not be linked. Check the number and your access.");
      const refreshed = await fetch(`/api/tickets/${ticket.apiId}/relations?workspace=${workspace.toLowerCase()}`, { credentials: "same-origin" });
      if (!refreshed.ok) throw new Error("The ticket was linked, but the list could not be refreshed.");
      setRelatedTickets(((await refreshed.json()) as { related: typeof relatedTickets }).related);
      setRelatedNumber("");
    } catch (reason) { setRelatedError(reason instanceof Error ? reason.message : "The ticket could not be linked."); }
    finally { setRelatedBusy(false); }
  }
  async function previewMerge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!ticket.apiId)return;
    setMergeBusy(true);setRelatedError("");
    try {
      const response=await fetch(`/api/tickets/${ticket.apiId}/relations/merge-preview`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspace:workspace.toLowerCase(),targetTicketNumber:mergeNumber.trim().toUpperCase()})});
      const payload=await response.json() as NonNullable<typeof mergePreview> & {message?:string|string[]};
      if(!response.ok)throw new Error(Array.isArray(payload.message)?payload.message.join(" "):payload.message||"Merge preview unavailable.");
      setMergePreview(payload);
    }catch(error){setRelatedError(error instanceof Error?error.message:"Merge preview unavailable.");}
    finally{setMergeBusy(false);}
  }
  async function mergeInto() {
    if (!ticket.apiId || !mergePreview) return;
    setMergeBusy(true); setRelatedError("");
    try {
      const response = await fetch(`/api/tickets/${ticket.apiId}/relations/merge`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspace: workspace.toLowerCase(), targetTicketNumber: `HD-${mergePreview.target.number}` }) });
      const payload = await response.json().catch(() => null) as { targetTicketId?: string; message?: string | string[] } | null;
      if (!response.ok || !payload?.targetTicketId) throw new Error(Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message ?? "The tickets could not be merged.");
      window.location.assign(`/?workspace=${workspace.toLowerCase()}&page=${encodeURIComponent(workspace === "Admin" ? "All tickets" : "All team tickets")}&ticket=${payload.targetTicketId}`);
    } catch (reason) { setMergePreview(null);setRelatedError(reason instanceof Error ? reason.message : "The tickets could not be merged."); setMergeBusy(false); }
  }
  const [satisfactionEnabled, setSatisfactionEnabled] = useState(false);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [satisfactionFeedback, setSatisfactionFeedback] = useState<{ rating: number; comment: string | null; createdAt: string } | null>(null);
  const [selectedRating, setSelectedRating] = useState(0);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [isConfirmingFeedback, setIsConfirmingFeedback] = useState(false);
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [isConfirmingInternalTemplate, setIsConfirmingInternalTemplate] = useState(false);
  const [followers, setFollowers] = useState<TicketFollower[]>([]);
  const [draftFollowers, setDraftFollowers] = useState<TicketFollower[]>([]);
  const [viewerFollowerAccessLevel, setViewerFollowerAccessLevel] = useState<TicketFollower["accessLevel"] | null>(null);
  const [followerOptions, setFollowerOptions] = useState<FollowerOptions | null>(null);
  const [followerOptionsLoading, setFollowerOptionsLoading] = useState(false);
  const [followerError, setFollowerError] = useState("");
  const [followerSuccess, setFollowerSuccess] = useState("");
  const [newFollowerId, setNewFollowerId] = useState("");
  const [newFollowerAccessLevel, setNewFollowerAccessLevel] = useState<TicketFollower["accessLevel"]>("view_only");
  const [isSavingFollowers, setIsSavingFollowers] = useState(false);
  const [currentStatus, setCurrentStatus] = useState(ticket.status);
  const [statusSelection, setStatusSelection] = useState(ticket.statusKey ?? statusKeyForLabel(ticket.status));
  const [isSavingStatus, setIsSavingStatus] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [statusSuccess, setStatusSuccess] = useState("");
  const [assignment, setAssignment] = useState<TicketAssignment>({
    teamId: ticket.teamId ?? "",
    teamName: ticket.team,
    assigneeId: ticket.assigneeId ?? null,
    assigneeName: ticket.assignee,
    coAssignees: [],
  });
  const [assignmentOptions, setAssignmentOptions] = useState<AssignmentOptions | null>(null);
  const [assignmentOptionsLoading, setAssignmentOptionsLoading] = useState(false);
  const [assignmentError, setAssignmentError] = useState("");
  const [assignmentSuccess, setAssignmentSuccess] = useState("");
  const [isSavingAssignment, setIsSavingAssignment] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState(ticket.teamId ?? "");
  const [selectedPrimaryId, setSelectedPrimaryId] = useState(ticket.assigneeId ?? "");
  const [selectedCoAssigneeIds, setSelectedCoAssigneeIds] = useState<string[]>([]);
  const [keepPreviousPrimary, setKeepPreviousPrimary] = useState(false);
  const [agentSearch, setAgentSearch] = useState("");
  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [isSavingDetails, setIsSavingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [detailsSuccess, setDetailsSuccess] = useState("");
  const [editedTitle, setEditedTitle] = useState(ticket.subject);
  const [editedDescription, setEditedDescription] = useState(ticket.description ?? "");
  const [editedCategory, setEditedCategory] = useState(ticket.categoryKey ?? "report_issue");
  const [editedPriority, setEditedPriority] = useState(ticket.priorityKey ?? ticket.priority.toLowerCase());
  const [editedCustomFieldValues, setEditedCustomFieldValues] = useState<Record<string, string>>({});
  const [editReason, setEditReason] = useState("");
  const [isLoading, setIsLoading] = useState(isAuthenticated);
  const [loadError, setLoadError] = useState("");
  const [sendError, setSendError] = useState("");
  const [message, setMessage] = useState("");
  const [savedReplies, setSavedReplies] = useState<SavedReply[]>([]);
  const [insertedSavedReplyVisibility, setInsertedSavedReplyVisibility] = useState<SavedReply["visibility"] | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [pendingAttachmentCommentId, setPendingAttachmentCommentId] = useState<string | null>(null);
  const [isInternal, setIsInternal] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isReopening, setIsReopening] = useState(false);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const userHasPermission = (permission: string) => !isAuthenticated || permissions.includes(permission);
  const isTicketRequester = Boolean(ticket.requesterId && ticket.requesterId === userId);
  const canWriteInRequesterWorkspace = !isAuthenticated || isTicketRequester || viewerFollowerAccessLevel === "contributor";
  const canWriteInternalNote = workspace !== "Requester" && userHasPermission("tickets.internal_note");
  const canPublicReply = workspace === "Requester"
    ? canWriteInRequesterWorkspace && (userHasPermission("tickets.reply") || viewerFollowerAccessLevel === "contributor")
    : userHasPermission("tickets.reply");
  const canUploadAttachment = workspace === "Requester"
    ? canWriteInRequesterWorkspace && (userHasPermission("tickets.upload") || viewerFollowerAccessLevel === "contributor")
    : userHasPermission("tickets.upload");
  const canLoadSavedReplies = isAuthenticated && workspace !== "Requester" && permissions.includes("tickets.reply")
    && (permissions.includes("tickets.view_team") || permissions.includes("tickets.view_all"));
  const isWaitingForReopen = currentStatus === "Resolved" || currentStatus === "Closed" || currentStatus === "Cancelled";
  const canReopen = workspace === "Requester"
    ? userHasPermission("tickets.reopen") && (!isAuthenticated || isTicketRequester) && (currentStatus === "Resolved" || currentStatus === "Cancelled")
    : userHasPermission("tickets.reopen") && isWaitingForReopen;
  const canManageAssignment = isAuthenticated && userHasPermission("tickets.assign") && workspace !== "Requester" && Boolean(ticket.apiId)
    && !["Resolved", "Closed", "Cancelled"].includes(currentStatus);
  const canEditDetails = isAuthenticated && userHasPermission("tickets.edit") && workspace !== "Requester" && Boolean(ticket.apiId)
    && !["Resolved", "Closed", "Cancelled"].includes(currentStatus);
  const canChangeStatus = isAuthenticated && userHasPermission("tickets.change_status") && workspace !== "Requester" && Boolean(ticket.apiId)
    && !["Resolved", "Closed", "Cancelled"].includes(currentStatus);
  const canManageFollowers = isAuthenticated && userHasPermission("tickets.manage_followers") && workspace !== "Requester" && Boolean(ticket.apiId);
  const isReadOnlyRequester = isAuthenticated && !canPublicReply && !canWriteInternalNote;
  const canCurrentUserClaim = userHasPermission("tickets.claim") && Boolean(assignmentOptions?.agents.some((agent) => agent.id === userId && agent.teamIds.includes(assignment.teamId)));

  useEffect(() => {
    setIsInternal(canWriteInternalNote && !canPublicReply);
  }, [canPublicReply, canWriteInternalNote]);

  useEffect(() => {
    if (!isConfirmingInternalTemplate && !isConfirmingFeedback && !isEditingDetails) return;
    function closeDialogOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || isSending || isSubmittingFeedback || isSavingDetails) return;
      event.preventDefault();
      if (isConfirmingInternalTemplate) setIsConfirmingInternalTemplate(false);
      else if (isConfirmingFeedback) setIsConfirmingFeedback(false);
      else if (isEditingDetails) setIsEditingDetails(false);
    }
    document.addEventListener("keydown", closeDialogOnEscape);
    return () => document.removeEventListener("keydown", closeDialogOnEscape);
  }, [isConfirmingInternalTemplate, isConfirmingFeedback, isEditingDetails, isSending, isSubmittingFeedback, isSavingDetails]);

  useEffect(() => {
    setInsertedSavedReplyVisibility(null);
    setIsConfirmingInternalTemplate(false);
  }, [ticket.id]);

  useEffect(() => {
    let active = true;
    if (!canLoadSavedReplies) {
      setSavedReplies([]);
      return () => { active = false; };
    }
    fetch("/api/saved-replies", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.json() as Promise<{ replies?: SavedReply[] }>;
      })
      .then((payload) => { if (active && Array.isArray(payload?.replies)) setSavedReplies(payload.replies); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [canLoadSavedReplies]);

  useEffect(() => {
    setCurrentStatus(ticket.status);
    setStatusSelection(ticket.statusKey ?? statusKeyForLabel(ticket.status));
    setStatusError("");
    setStatusSuccess("");
    setIsEditingDetails(false);
    setDetailsError("");
    setDetailsSuccess("");
    setFollowers([]);
    setDraftFollowers([]);
    setViewerFollowerAccessLevel(null);
    setFollowerError("");
    setFollowerSuccess("");
    setNewFollowerId("");
  }, [ticket.id, ticket.status]);

  useEffect(() => {
    let active = true;
    setComments([]);
    setAttachments([]);
    setActivity([]);
    setSatisfactionEnabled(false);
    setFeedbackSubmitted(false);
    setSatisfactionFeedback(null);
    setSelectedRating(0);
    setFeedbackComment("");
    setFeedbackError("");
    setFollowers([]);
    setDraftFollowers([]);
    setViewerFollowerAccessLevel(null);
    setLoadError("");

    if (!isAuthenticated) {
      if (ticket.id === "HD-2839") {
        setComments([{
          id: "preview-reply-1",
          authorId: "preview-agent",
          authorName: "Mia Chen",
          body: "Thanks for the request. I’m checking what is available and will follow up here.",
          isInternal: false,
          createdAt: new Date(Date.now() - 42 * 60_000).toISOString(),
        }]);
      }
      setIsLoading(false);
      return () => { active = false; };
    }

    if (!ticket.apiId) {
      setLoadError("This ticket is missing its server record. Refresh the queue and try again.");
      setIsLoading(false);
      return () => { active = false; };
    }

    setIsLoading(true);
    fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}?workspace=${workspace.toLowerCase()}`, {
      credentials: "same-origin",
    })
      .then(async (response) => {
        if (!response.ok) {
          const payload = await response.json().catch(() => null) as { message?: string } | null;
          throw new Error(payload?.message ?? "Ticket details could not be loaded.");
        }
        return response.json() as Promise<DetailPayload>;
      })
      .then((payload) => {
        if (active) {
          setComments(payload.ticket.comments);
          setAttachments(payload.ticket.attachments ?? []);
          setActivity(payload.ticket.activity ?? []);
          setSatisfactionEnabled(payload.ticket.satisfactionEnabled === true);
          setFeedbackSubmitted(payload.ticket.feedbackSubmitted === true);
          setSatisfactionFeedback(payload.ticket.satisfactionFeedback ?? null);
          const nextFollowers = payload.ticket.followers ?? [];
          setFollowers(nextFollowers);
          setDraftFollowers(nextFollowers);
          setViewerFollowerAccessLevel(payload.ticket.viewerFollowerAccessLevel ?? null);
          const nextAssignment: TicketAssignment = {
            teamId: payload.ticket.teamId ?? ticket.teamId ?? "",
            teamName: payload.ticket.teamName ?? ticket.team,
            assigneeId: payload.ticket.assigneeId ?? ticket.assigneeId ?? null,
            assigneeName: payload.ticket.assigneeName ?? ticket.assignee,
            coAssignees: payload.ticket.coAssignees ?? [],
          };
          setAssignment(nextAssignment);
        }
      })
      .catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : "Ticket details could not be loaded.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => { active = false; };
  }, [isAuthenticated, ticket.apiId, ticket.id, workspace]);

  useEffect(() => {
    let active = true;
    setAssignmentOptions(null);
    setAssignmentError("");
    if (!canManageAssignment || !ticket.apiId) return () => { active = false; };

    setAssignmentOptionsLoading(true);
    fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/assignment-options?workspace=${workspace.toLowerCase()}`, {
      credentials: "same-origin",
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as { options?: AssignmentOptions; message?: string | string[] } | null;
        if (!response.ok) {
          const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
          throw new Error(serverMessage ?? "Assignment options could not be loaded.");
        }
        if (!payload?.options) throw new Error("The server returned incomplete assignment options.");
        return payload.options;
      })
      .then((options) => { if (active) setAssignmentOptions(options); })
      .catch((error: unknown) => {
        if (active) setAssignmentError(error instanceof Error ? error.message : "Assignment options could not be loaded.");
      })
      .finally(() => { if (active) setAssignmentOptionsLoading(false); });

    return () => { active = false; };
  }, [canManageAssignment, ticket.apiId, workspace]);

  useEffect(() => {
    let active = true;
    setFollowerOptions(null);
    setFollowerError("");
    if (!canManageFollowers || !ticket.apiId) return () => { active = false; };

    setFollowerOptionsLoading(true);
    fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/follower-options?workspace=${workspace.toLowerCase()}`, {
      credentials: "same-origin",
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as { options?: FollowerOptions; message?: string | string[] } | null;
        if (!response.ok) {
          const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
          throw new Error(serverMessage ?? "Follower options could not be loaded.");
        }
        if (!payload?.options) throw new Error("The server returned incomplete follower options.");
        return payload.options;
      })
      .then((options) => { if (active) setFollowerOptions(options); })
      .catch((error: unknown) => {
        if (active) setFollowerError(error instanceof Error ? error.message : "Follower options could not be loaded.");
      })
      .finally(() => { if (active) setFollowerOptionsLoading(false); });

    return () => { active = false; };
  }, [canManageFollowers, ticket.apiId, workspace]);

  useEffect(() => {
    setSelectedTeamId(assignment.teamId);
    setSelectedPrimaryId(assignment.assigneeId ?? "");
    setSelectedCoAssigneeIds(assignment.coAssignees.map((assignee) => assignee.id));
    setKeepPreviousPrimary(false);
  }, [assignment]);

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await sendReply();
  }

  async function sendReply(confirmedInternalTemplateAsPublic = false) {
    if (insertedSavedReplyVisibility === "internal" && !isInternal && !confirmedInternalTemplateAsPublic) {
      setIsConfirmingInternalTemplate(true);
      return;
    }
    if (!isInternal && !canPublicReply) {
      setSendError("This ticket is view-only for your account.");
      return;
    }
    if (isInternal && !canWriteInternalNote) {
      setSendError("Your account cannot add private notes.");
      return;
    }
    if (selectedFiles.length > 0 && !canUploadAttachment) {
      setSendError("Your account cannot upload attachments to this ticket.");
      return;
    }
    const body = message.trim();
    if (!body && selectedFiles.length === 0) return;
    if (!body && selectedFiles.length > 0 && isInternal && canWriteInternalNote) {
      setSendError("Add a private note to keep these files internal, or switch to a public reply.");
      return;
    }
    setSendError("");
    setIsSending(true);
    let ticketChanged = false;

    try {
      let commentId = pendingAttachmentCommentId;
      if (body) {
        let nextComment: TicketComment;
        if (isAuthenticated) {
          if (!ticket.apiId) throw new Error("This ticket is missing its server record. Refresh the queue and try again.");
          const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/comments`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ workspace: workspace.toLowerCase(), body, isInternal }),
          });
          const payload = await response.json().catch(() => null) as { comment?: TicketComment; message?: string | string[] } | null;
          if (!response.ok) {
            const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
            throw new Error(serverMessage ?? "Your reply could not be sent.");
          }
          if (!payload?.comment) throw new Error("The server returned an incomplete reply.");
          nextComment = payload.comment;
        } else {
          nextComment = {
            id: "preview-" + Date.now(),
            authorId: "preview-user",
            authorName: canWriteInternalNote && isInternal ? "You · internal note" : userName,
            body,
            isInternal: canWriteInternalNote && isInternal,
            createdAt: new Date().toISOString(),
          };
        }
        setComments((current) => [...current, nextComment]);
        onUpdated();
        ticketChanged = true;
        commentId = nextComment.id;
        setMessage("");
        setInsertedSavedReplyVisibility(null);
        setIsInternal(canWriteInternalNote && !canPublicReply);
      }

      if (selectedFiles.length > 0 && isAuthenticated) {
        if (!ticket.apiId) throw new Error("This ticket is missing its server record. Refresh the queue and try again.");
        if (commentId) setPendingAttachmentCommentId(commentId);
        const formData = new FormData();
        formData.append("workspace", workspace.toLowerCase());
        if (commentId) formData.append("commentId", commentId);
        selectedFiles.forEach((file) => formData.append("files", file));
        const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/attachments`, {
          method: "POST",
          credentials: "same-origin",
          body: formData,
        });
        const payload = await response.json().catch(() => null) as { attachments?: TicketAttachment[]; message?: string | string[] } | null;
        if (!response.ok) {
          const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
          throw new Error(serverMessage ?? "The attachments could not be uploaded.");
        }
        if (!payload?.attachments) throw new Error("The server returned an incomplete attachment response.");
        setAttachments((current) => [...current, ...payload.attachments!]);
        ticketChanged = true;
        setSelectedFiles([]);
        setPendingAttachmentCommentId(null);
        if (attachmentInput.current) attachmentInput.current.value = "";
      } else if (selectedFiles.length > 0) {
        setSendError("Sign in to upload files to this ticket.");
        return;
      }
      if (!ticketChanged) onUpdated();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Your reply could not be sent.");
    } finally {
      setIsSending(false);
    }
  }

  function appendSavedReply(replyId: string) {
    const reply = savedReplies.find((item) => item.id === replyId);
    if (!reply) return;
    const values: Record<string, string> = {
      requester_name: ticket.requester,
      ticket_number: ticket.id,
      ticket_title: ticket.subject,
      team_name: ticket.team,
    };
    const resolvedBody = reply.body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_match, key: string) => values[key.toLowerCase()] ?? "");
    const next = message.trim() ? `${message.trim()}\n\n${resolvedBody}` : resolvedBody;
    if (next.length > 10_000) {
      setSendError("There is not enough room to add this saved reply. Shorten your draft and try again.");
      return;
    }
    setSendError("");
    setMessage(next);
    setInsertedSavedReplyVisibility(reply.visibility);
  }

  async function reopenTicket() {
    setSendError("");
    setIsReopening(true);
    try {
      if (isAuthenticated) {
        if (!ticket.apiId) throw new Error("This ticket is missing its server record. Refresh the queue and try again.");
        const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/reopen`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspace: workspace.toLowerCase() }),
        });
        const payload = await response.json().catch(() => null) as { ticket?: { statusGroup?: string }; message?: string | string[] } | null;
        if (!response.ok) {
          const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
          throw new Error(serverMessage ?? "The ticket could not be reopened.");
        }
        if (payload?.ticket?.statusGroup !== "active") throw new Error("The server returned an unexpected ticket status.");
      }
      setCurrentStatus("In progress");
      setIsInternal(canWriteInternalNote && !canPublicReply);
      onUpdated({ status: "In progress" });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "The ticket could not be reopened.");
    } finally {
      setIsReopening(false);
    }
  }

  function applyAssignment(next: TicketAssignment) {
    setAssignment(next);
    setAssignmentError("");
    setAssignmentSuccess("Assignment saved.");
    onUpdated({
      team: next.teamName,
      teamId: next.teamId,
      assignee: next.assigneeName,
      assigneeId: next.assigneeId,
      isPrimaryAssignee: next.assigneeId === userId,
    });
  }

  async function claimTicket() {
    if (!ticket.apiId) return;
    setAssignmentError("");
    setAssignmentSuccess("");
    setIsClaiming(true);
    try {
      const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/claim`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspace: "agent" }),
      });
      const payload = await response.json().catch(() => null) as { assignment?: TicketAssignment; message?: string | string[] } | null;
      if (!response.ok) {
        const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
        throw new Error(serverMessage ?? "This ticket could not be claimed.");
      }
      if (!payload?.assignment) throw new Error("The server returned an incomplete assignment.");
      applyAssignment(payload.assignment);
      setAssignmentSuccess("Ticket claimed.");
    } catch (error) {
      setAssignmentError(error instanceof Error ? error.message : "This ticket could not be claimed.");
    } finally {
      setIsClaiming(false);
    }
  }

  async function saveAssignment() {
    if (!ticket.apiId || !selectedTeamId) return;
    setAssignmentError("");
    setAssignmentSuccess("");
    setIsSavingAssignment(true);
    try {
      const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/assignment`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspace: workspace.toLowerCase(),
          teamId: selectedTeamId,
          primaryAssigneeId: selectedPrimaryId || null,
          coAssigneeIds: selectedCoAssigneeIds,
          keepPreviousPrimaryAsCoAssignee: keepPreviousPrimary,
        }),
      });
      const payload = await response.json().catch(() => null) as { assignment?: TicketAssignment; message?: string | string[] } | null;
      if (!response.ok) {
        const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
        throw new Error(serverMessage ?? "The assignment could not be saved.");
      }
      if (!payload?.assignment) throw new Error("The server returned an incomplete assignment.");
      applyAssignment(payload.assignment);
    } catch (error) {
      setAssignmentError(error instanceof Error ? error.message : "The assignment could not be saved.");
    } finally {
      setIsSavingAssignment(false);
    }
  }

  function addFollower() {
    const requester = followerOptions?.requesters.find((person) => person.id === newFollowerId);
    if (!requester || draftFollowers.length >= 50) return;
    setDraftFollowers((current) => [...current, { userId: requester.id, displayName: requester.displayName, accessLevel: newFollowerAccessLevel }]);
    setNewFollowerId("");
    setFollowerError("");
    setFollowerSuccess("");
  }

  async function saveFollowers() {
    if (!ticket.apiId) return;
    setFollowerError("");
    setFollowerSuccess("");
    setIsSavingFollowers(true);
    try {
      const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/followers`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspace: workspace.toLowerCase(),
          followers: draftFollowers.map(({ userId, accessLevel }) => ({ userId, accessLevel })),
        }),
      });
      const payload = await response.json().catch(() => null) as { ticket?: DetailPayload["ticket"]; message?: string | string[] } | null;
      if (!response.ok) {
        const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
        throw new Error(serverMessage ?? "Follower access could not be saved.");
      }
      const updated = payload?.ticket;
      if (!updated || !updated.followers) throw new Error("The server returned an incomplete follower list.");
      setFollowers(updated.followers);
      setDraftFollowers(updated.followers);
      setViewerFollowerAccessLevel(updated.viewerFollowerAccessLevel ?? null);
      setFollowerSuccess("Follower access updated.");
      onUpdated();
    } catch (error) {
      setFollowerError(error instanceof Error ? error.message : "Follower access could not be saved.");
    } finally {
      setIsSavingFollowers(false);
    }
  }

  function openDetailsEditor() {
    const fields = ticket.customFields ?? {};
    const categoryKey = ticket.categoryKey
      ?? formCategories.find((category) => category.name === ticket.category)?.key
      ?? "report_issue";
    setEditedTitle(ticket.subject);
    setEditedDescription(ticket.description ?? "");
    setEditedCategory(categoryKey);
    setEditedPriority(ticket.priorityKey ?? ticket.priority.toLowerCase());
    const selectedFields = formCategories.find((form) => form.key === categoryKey)?.fields ?? [];
    setEditedCustomFieldValues(visibleTicketFieldValues(selectedFields, Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value === undefined || value === null ? "" : String(value)]))));
    setEditReason("");
    setDetailsError("");
    setDetailsSuccess("");
    setIsEditingDetails(true);
  }

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ticket.apiId) return;
    setDetailsError("");
    setIsSavingDetails(true);
    const selectedForm = formCategories.find((form) => form.key === editedCategory);
    const customFields = ticketFieldValuesToPayload(selectedForm?.fields ?? [], editedCustomFieldValues);

    try {
      const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/details`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspace: workspace.toLowerCase(),
          title: editedTitle.trim(),
          description: editedDescription.trim(),
          categoryKey: editedCategory,
          priorityKey: editedPriority,
          customFields,
          reason: editReason.trim(),
        }),
      });
      const payload = await response.json().catch(() => null) as { ticket?: DetailPayload["ticket"]; message?: string | string[] } | null;
      if (!response.ok) {
        const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
        throw new Error(serverMessage ?? "Ticket details could not be saved.");
      }
      const updated = payload?.ticket;
      if (!updated) throw new Error("The server returned incomplete ticket details.");
      const priorityName = updated.priorityName ?? (updated.priorityKey === "urgent" ? "Urgent" : updated.priorityKey === "high" ? "High" : updated.priorityKey === "low" ? "Low" : "Normal");
      onUpdated({
        subject: updated.title,
        description: updated.description,
        category: updated.categoryName ?? formCategories.find((category) => category.key === updated.categoryKey)?.name ?? ticket.category,
        categoryKey: updated.categoryKey,
        priority: priorityName as TicketSummary["priority"],
        priorityKey: updated.priorityKey,
        customFields: updated.customFields,
      });
      setIsEditingDetails(false);
      setDetailsSuccess("Ticket details updated.");
    } catch (error) {
      setDetailsError(error instanceof Error ? error.message : "Ticket details could not be saved.");
    } finally {
      setIsSavingDetails(false);
    }
  }

  async function saveStatus() {
    if (!ticket.apiId) return;
    setStatusError("");
    setStatusSuccess("");
    setIsSavingStatus(true);
    try {
      const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/status`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspace: workspace.toLowerCase(), statusKey: statusSelection }),
      });
      const payload = await response.json().catch(() => null) as { ticket?: DetailPayload["ticket"]; message?: string | string[] } | null;
      if (!response.ok) {
        const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
        throw new Error(serverMessage ?? "Ticket status could not be updated.");
      }
      const updated = payload?.ticket;
      if (!updated) throw new Error("The server returned incomplete ticket status.");
      const statusName = updated.statusName ?? (updated.statusKey === "waiting_on_requester" ? "Waiting on requester" : updated.statusKey === "in_progress" ? "In progress" : updated.statusKey === "resolved" ? "Resolved" : updated.statusKey === "cancelled" ? "Cancelled" : "New");
      setCurrentStatus(statusName as TicketSummary["status"]);
      setStatusSelection(updated.statusKey ?? statusSelection);
      setStatusSuccess(`Status changed to ${statusName}.`);
      onUpdated({ status: statusName as TicketSummary["status"], statusKey: updated.statusKey });
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : "Ticket status could not be updated.");
    } finally {
      setIsSavingStatus(false);
    }
  }

  async function submitSatisfactionFeedback() {
    if (!ticket.apiId || selectedRating < 1 || selectedRating > 5) return;
    setFeedbackError("");
    setIsSubmittingFeedback(true);
    try {
      const response = await fetch(`/api/tickets/${encodeURIComponent(ticket.apiId)}/feedback`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rating: selectedRating, comment: feedbackComment }),
      });
      const payload = await response.json().catch(() => null) as { feedback?: { rating: number; comment: string | null; createdAt: string }; message?: string | string[] } | null;
      if (!response.ok) {
        const serverMessage = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
        throw new Error(serverMessage ?? "Your feedback could not be submitted.");
      }
      if (!payload?.feedback) throw new Error("The server returned an incomplete feedback response.");
      setSatisfactionFeedback(payload.feedback);
      setFeedbackSubmitted(true);
      setIsConfirmingFeedback(false);
      setFeedbackComment("");
    } catch (error) {
      setFeedbackError(error instanceof Error ? error.message : "Your feedback could not be submitted.");
    } finally {
      setIsSubmittingFeedback(false);
    }
  }

  const ticketFormFields = formCategories.find((category) => category.key === ticket.categoryKey)?.fields ?? [];
  const storedCustomFields = ticket.customFields ?? {};
  const fieldValuesForVisibility = Object.fromEntries(Object.entries(storedCustomFields).map(([key, value]) => [key, value === undefined || value === null ? "" : String(value)]));
  const visibleFieldKeys = new Set(visibleTicketFormFields(ticketFormFields, fieldValuesForVisibility).map((field) => field.key));
  const customFields = Object.entries(storedCustomFields)
    .filter(([key, value]) => value !== "" && value !== null && value !== undefined && (!ticketFormFields.find((field) => field.key === key)?.visibleWhen || visibleFieldKeys.has(key)))
    .map(([key, value]) => ({ label: labelForTicketField(key, ticketFormFields), value: String(value) }));
  const editableCategories = formCategories.filter((category) => (category.isActive && category.teamIsActive) || category.key === editedCategory);
  const filteredCoAssigneeCandidates = (assignmentOptions?.agents ?? []).filter((agent) =>
    agent.displayName.toLowerCase().includes(agentSearch.trim().toLowerCase()));
  const currentTeamAgents = (assignmentOptions?.agents ?? []).filter((agent) => agent.teamIds.includes(selectedTeamId));
  const suggestedAgent = selectedTeamId === assignment.teamId
    ? [...currentTeamAgents].sort((a, b) => a.openTicketCount - b.openTicketCount || a.displayName.localeCompare(b.displayName))[0]
    : undefined;
  const assignmentChanged = selectedTeamId !== assignment.teamId
    || selectedPrimaryId !== (assignment.assigneeId ?? "")
    || selectedCoAssigneeIds.slice().sort().join(",") !== assignment.coAssignees.map((person) => person.id).sort().join(",");
  const followerDraftSignature = (people: TicketFollower[]) => people.map((person) => `${person.userId}:${person.accessLevel}`).sort().join("|");
  const followersChanged = followerDraftSignature(draftFollowers) !== followerDraftSignature(followers);
  const availableFollowerOptions = (followerOptions?.requesters ?? []).filter((person) => !draftFollowers.some((follower) => follower.userId === person.id));
  const shouldOfferKeepPrevious = Boolean(assignment.assigneeId)
    && (selectedTeamId !== assignment.teamId || selectedPrimaryId !== assignment.assigneeId);

  return (
    <div className="ticket-detail-page">
      <div className="ticket-detail-heading">
        <button className="detail-back-button" onClick={onBack}><ArrowLeft size={15} /> Back to tickets</button>
        <div className="detail-title-row">
          <div className="detail-title-copy">
            <div className="detail-ticket-id">{ticket.id} <span>·</span> {ticket.category}</div>
            <h1>{ticket.subject}</h1>
            <p>Submitted by {ticket.requester} <span>·</span> {formatDate(ticket.createdAt)}</p>
          </div>
          <div className="detail-ticket-badges">
            <span className={`priority-badge priority-${ticket.priority.toLowerCase()}`}>{ticket.priority}</span>
            <span className={`status-label status-${currentStatus.toLowerCase().replaceAll(" ", "-")}`}>{currentStatus}</span>
            {canEditDetails && <button type="button" className="quiet-button edit-details-button" onClick={openDetailsEditor}><Pencil size={13} />Edit details</button>}
            {canReopen && <button type="button" className="quiet-button reopen-button" onClick={() => void reopenTicket()} disabled={isReopening}><RotateCcw size={13} />{isReopening ? "Reopening…" : workspace === "Requester" ? "Reopen request" : "Reopen ticket"}</button>}
          </div>
        </div>
      </div>

      {sendError && <div className="ticket-detail-error" role="alert">{sendError}</div>}
      {detailsSuccess && <div className="ticket-detail-success" role="status"><Check size={13} />{detailsSuccess}</div>}
      {ticket.apiId && (relatedTickets.length > 0 || workspace !== "Requester" && permissions.includes("tickets.edit")) && <section className="panel ticket-related-panel" aria-labelledby="ticket-related-title">
        <div className="panel-heading"><div><h2 id="ticket-related-title">Related tickets</h2><p>Requests connected to this issue</p></div></div>
        {relatedTickets.length > 0 && <ul className="ticket-related-list">{relatedTickets.map((related) => <li key={related.id}><a href={`/?workspace=${workspace.toLowerCase()}&page=${encodeURIComponent(workspace === "Requester" ? "My requests" : workspace === "Admin" ? "All tickets" : "All team tickets")}&ticket=${related.id}`}>{`HD-${related.ticketNumber}`} · {related.title}</a></li>)}</ul>}
        {workspace !== "Requester" && permissions.includes("tickets.edit") && <form className="ticket-related-form" onSubmit={(event) => void linkRelated(event)}><label><span className="sr-only">Related ticket number</span><input value={relatedNumber} onChange={(event) => setRelatedNumber(event.target.value)} placeholder="HD-123" pattern="HD-[0-9]+" required /></label><button className="secondary-button" disabled={relatedBusy}>Link ticket</button></form>}
        {mergePreview && <AdminCreateModal title="Review ticket merge" eyebrow="TICKET MERGE" description="This action is permanent. The source ticket will redirect to the destination." onClose={()=>setMergePreview(null)} busy={mergeBusy}>
          <div className="settings-collapsible-content"><p><strong>Source</strong> HD-{mergePreview.source.number} · {mergePreview.source.title}</p>
            <p><strong>Destination</strong> HD-{mergePreview.target.number} · {mergePreview.target.title}</p>
            <p>{mergePreview.counts.comments} replies and notes, {mergePreview.counts.attachments} attachments, {mergePreview.counts.activity} activity entries will move.</p>
            <div className="form-actions"><button className="secondary-button" disabled={mergeBusy} onClick={()=>setMergePreview(null)}>Cancel</button><button className="primary-button" disabled={mergeBusy} onClick={()=>void mergeInto()}>{mergeBusy?"Merging…":"Confirm merge"}</button></div>
          </div>
        </AdminCreateModal>}
        {workspace !== "Requester" && permissions.includes("tickets.edit") && permissions.includes("tickets.change_status") && <form className="ticket-related-form" onSubmit={(event) => void previewMerge(event)}><label><span className="sr-only">Destination ticket number</span><input value={mergeNumber} onChange={(event) => setMergeNumber(event.target.value)} placeholder="Destination HD-123" pattern="HD-[0-9]+" required /></label><button className="secondary-button" disabled={mergeBusy}>Preview merge</button></form>}
        {relatedError && <p className="ticket-detail-error" role="alert">{relatedError}</p>}
      </section>}
      {statusError && <div className="ticket-detail-error" role="alert">{statusError}</div>}
      {statusSuccess && <div className="ticket-detail-success" role="status"><Check size={13} />{statusSuccess}</div>}

      {canManageAssignment && <section className="panel assignment-panel" aria-labelledby="assignment-title">
        <div className="panel-heading assignment-heading">
          <div><h2 id="assignment-title">Assignment</h2><p>Route the ticket and choose who will work on it</p></div>
          {workspace === "Agent" && !assignment.assigneeId && canCurrentUserClaim && <button type="button" className="quiet-button assignment-claim-button" onClick={() => void claimTicket()} disabled={isClaiming || isSavingAssignment}>
            <UserRoundPlus size={13} />{isClaiming ? "Claiming…" : "Claim ticket"}
          </button>}
        </div>
        {assignmentError && <div className="ticket-detail-error assignment-alert" role="alert">{assignmentError}</div>}
        {assignmentSuccess && <div className="assignment-success" role="status"><Check size={13} />{assignmentSuccess}</div>}
        {assignmentOptionsLoading ? <div className="assignment-loading"><Clock3 size={14} /> Loading assignment options…</div> : assignmentOptions && <div className="assignment-content">
          <div className="assignment-fields">
            <label className="assignment-field"><span>Team</span>
              <select value={selectedTeamId} onChange={(event) => {
                const nextTeamId = event.target.value;
                const selectedAgent = assignmentOptions.agents.find((agent) => agent.id === selectedPrimaryId);
                if (selectedAgent && !selectedAgent.teamIds.includes(nextTeamId)) setSelectedPrimaryId("");
                setSelectedTeamId(nextTeamId);
                setAssignmentSuccess("");
              }}>
                {assignmentOptions.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </select>
            </label>
            <label className="assignment-field"><span>Primary assignee</span>
              <select value={selectedPrimaryId} onChange={(event) => { setSelectedPrimaryId(event.target.value); setAssignmentSuccess(""); }}>
                <option value="">Unassigned — team queue</option>
                {currentTeamAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.displayName} · {agent.openTicketCount} open</option>)}
              </select>
            </label>
          </div>
          {suggestedAgent && <p className="assignment-suggestion">Suggested: {suggestedAgent.displayName} has {suggestedAgent.openTicketCount} open {suggestedAgent.openTicketCount === 1 ? "ticket" : "tickets"} in this team. Assignment remains your choice.</p>}

          {shouldOfferKeepPrevious && <label className="assignment-keep-option">
            <input type="checkbox" checked={keepPreviousPrimary} onChange={(event) => setKeepPreviousPrimary(event.target.checked)} />
            <span>Keep {assignment.assigneeName ?? "the current primary assignee"} as a co-assignee</span>
          </label>}

          <div className="assignment-coassignees">
            <div className="assignment-coassignees-heading"><div><Users size={14} /><span>Co-assignees</span></div><small>{selectedCoAssigneeIds.length}/20</small></div>
            <p>Add agents from other teams when they need to contribute. The primary assignee stays with the selected team.</p>
            <label className="assignment-search"><span className="sr-only">Search agents</span><input type="search" value={agentSearch} onChange={(event) => setAgentSearch(event.target.value)} placeholder="Find an agent" /></label>
            <div className="assignment-agent-list" role="group" aria-label="Co-assignees">
              {filteredCoAssigneeCandidates.map((agent) => {
                const checked = selectedCoAssigneeIds.includes(agent.id);
                const isPrimary = agent.id === selectedPrimaryId;
                const crossTeam = !agent.teamIds.includes(selectedTeamId);
                return <label key={agent.id} className={`assignment-agent-option ${checked ? "is-selected" : ""}`}>
                  <input type="checkbox" checked={checked} disabled={isPrimary || (!checked && selectedCoAssigneeIds.length >= 20)} onChange={(event) => {
                    setSelectedCoAssigneeIds((current) => event.target.checked ? [...current, agent.id] : current.filter((id) => id !== agent.id));
                    setAssignmentSuccess("");
                  }} />
                  <span className="assignment-agent-avatar">{initialsFor(agent.displayName)}</span>
                  <span className="assignment-agent-name">{agent.displayName}{isPrimary && <small>Primary</small>}</span>
                  {crossTeam && <span className="assignment-cross-team">Other team</span>}
                </label>;
              })}
              {filteredCoAssigneeCandidates.length === 0 && <span className="assignment-no-agents">No agents match that search.</span>}
            </div>
          </div>

          <div className="assignment-footer">
            <span>{selectedTeamId !== assignment.teamId ? <><ArrowRightLeft size={12} /> Moving to {assignmentOptions.teams.find((team) => team.id === selectedTeamId)?.name ?? "another team"}</> : "Changes apply to this ticket only."}</span>
            <button type="button" className="primary-button assignment-save-button" onClick={() => void saveAssignment()} disabled={!assignmentChanged || isSavingAssignment || isClaiming}>
              <Check size={14} />{isSavingAssignment ? "Saving…" : "Save assignment"}
            </button>
          </div>
        </div>}
      </section>}

      <section className="panel follower-panel" aria-labelledby="followers-title">
        <div className="panel-heading follower-heading">
          <div><h2 id="followers-title">Followers</h2><p>{canManageFollowers ? "Give coworkers access to this ticket" : "People with access to this ticket"}</p></div>
          <span>{(canManageFollowers ? draftFollowers : followers).length} {((canManageFollowers ? draftFollowers : followers).length === 1) ? "person" : "people"}</span>
        </div>
        {followerError && <div className="ticket-detail-error follower-alert" role="alert">{followerError}</div>}
        {followerSuccess && <div className="assignment-success follower-success" role="status"><Check size={13} />{followerSuccess}</div>}

        {isLoading ? <div className="assignment-loading"><Clock3 size={14} /> Loading follower access…</div>
          : (canManageFollowers ? draftFollowers : followers).length > 0 ? <ul className="follower-list">
            {(canManageFollowers ? draftFollowers : followers).map((follower) => <li className="follower-row" key={follower.userId}>
              <span className="assignment-agent-avatar">{initialsFor(follower.displayName)}</span>
              <strong>{follower.displayName}</strong>
              {canManageFollowers ? <label className="follower-row-level"><span className="sr-only">Access for {follower.displayName}</span>
                <select aria-label={`Access for ${follower.displayName}`} value={follower.accessLevel} disabled={isSavingFollowers} onChange={(event) => {
                  const accessLevel = event.target.value as TicketFollower["accessLevel"];
                  setDraftFollowers((current) => current.map((person) => person.userId === follower.userId ? { ...person, accessLevel } : person));
                  setFollowerSuccess("");
                }}>
                  <option value="view_only">View-Only</option>
                  <option value="contributor">Contributor</option>
                </select>
              </label> : <span className={`follower-access-badge follower-access-${follower.accessLevel}`}>{follower.accessLevel === "view_only" ? "View-Only" : "Contributor"}</span>}
              {canManageFollowers && <button type="button" className="icon-button follower-remove" aria-label={`Remove ${follower.displayName}`} disabled={isSavingFollowers} onClick={() => {
                setDraftFollowers((current) => current.filter((person) => person.userId !== follower.userId));
                setFollowerSuccess("");
              }}><X size={14} /></button>}
            </li>)}
          </ul> : <div className="follower-empty">No followers have been added to this ticket.</div>}

        {canManageFollowers && <div className="follower-management">
          {followerOptionsLoading ? <div className="assignment-loading"><Clock3 size={14} /> Loading requester accounts…</div> : <>
            <div className="follower-add-controls">
              <label className="assignment-field"><span>Add a requester</span>
                <select value={newFollowerId} onChange={(event) => setNewFollowerId(event.target.value)} disabled={isSavingFollowers || availableFollowerOptions.length === 0}>
                  <option value="">Select an account</option>
                  {availableFollowerOptions.map((person) => <option value={person.id} key={person.id}>{person.displayName}</option>)}
                </select>
              </label>
              <label className="assignment-field"><span>Access level</span>
                <select value={newFollowerAccessLevel} onChange={(event) => setNewFollowerAccessLevel(event.target.value as TicketFollower["accessLevel"])} disabled={isSavingFollowers}>
                  <option value="view_only">View-Only</option>
                  <option value="contributor">Contributor</option>
                </select>
              </label>
              <button type="button" className="quiet-button follower-add-button" onClick={addFollower} disabled={!newFollowerId || isSavingFollowers || draftFollowers.length >= 50}><UserRoundPlus size={13} />Add follower</button>
            </div>
            <div className="follower-management-note">View-Only followers can read ticket details and public replies. Contributors can also reply and attach files. Agents and admins keep control of ticket fields and status.</div>
            <div className="assignment-footer follower-footer">
              <span>Up to 50 requester accounts per ticket.</span>
              <button type="button" className="primary-button assignment-save-button" onClick={() => void saveFollowers()} disabled={!followersChanged || isSavingFollowers}>
                <Check size={14} />{isSavingFollowers ? "Saving…" : "Save follower access"}
              </button>
            </div>
          </>}
        </div>}
      </section>

      {canChangeStatus && <section className="panel status-control-panel" aria-labelledby="status-control-title">
        <div className="panel-heading status-control-heading"><div><h2 id="status-control-title">Update status</h2><p>Let the requester and team know what happens next</p></div></div>
        <div className="status-control-content">
          <label className="assignment-field"><span>Status</span><select value={statusSelection} onChange={(event) => { setStatusSelection(event.target.value); setStatusSuccess(""); }}><option value="new">New</option><option value="in_progress">In progress</option><option value="waiting_on_requester">Waiting on requester</option><option value="resolved">Resolved</option><option value="cancelled">Cancelled</option></select></label>
          <button type="button" className="primary-button assignment-save-button" onClick={() => void saveStatus()} disabled={isSavingStatus || statusSelection === (ticket.statusKey ?? statusKeyForLabel(currentStatus))}><Check size={14} />{isSavingStatus ? "Updating…" : "Update status"}</button>
        </div>
      </section>}

      <section className="panel conversation-panel" aria-labelledby="conversation-title">
        <div className="panel-heading conversation-heading">
          <div><h2 id="conversation-title">Conversation</h2><p>Replies and updates on this ticket</p></div>
          <span className="conversation-count">{comments.length + 1} {comments.length === 0 ? "message" : "messages"}</span>
        </div>

        {loadError && <div className="ticket-detail-error" role="alert">{loadError}</div>}
        {attachmentNotice && <div className="ticket-detail-error attachment-notice" role="status">{attachmentNotice}</div>}

        <div className="conversation-list" aria-live="polite">
          <article className="conversation-message original-request">
            <div className="conversation-avatar user-avatar user-avatar-sky">{ticket.initials || initialsFor(ticket.requester)}</div>
            <div className="conversation-message-main">
              <div className="conversation-message-header"><strong>{ticket.requester}</strong><span>Request details · {formatDate(ticket.createdAt)}</span></div>
              <p>{ticket.description || "No additional details were included."}</p>
              {customFields.length > 0 && <dl className="equipment-summary">{customFields.map((field) => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>}
              <AttachmentLinks attachments={attachments.filter((attachment) => attachment.commentId === null)} ticketId={ticket.apiId} workspace={workspace} onPreview={openAttachmentPreview} />
              {!ticket.apiId && ticket.attachmentName && <div className="ticket-attachment-local"><Paperclip size={13} /><span>{ticket.attachmentName}</span></div>}
            </div>
          </article>

          {isLoading && <div className="conversation-empty"><Clock3 size={15} /> Loading replies…</div>}
          {!isLoading && comments.map((comment) => (
            <article className={`conversation-message ${comment.isInternal ? "internal-message" : ""}`} key={comment.id}>
              <div className="conversation-avatar user-avatar">{initialsFor(comment.authorName.replace(" · internal note", ""))}</div>
              <div className="conversation-message-main">
                <div className="conversation-message-header">
                  <strong>{comment.authorName.replace(" · internal note", "")}</strong>
                  <span>{comment.isInternal ? <><LockKeyhole size={11} /> Internal note</> : "Reply"} · {commentDate(comment.createdAt)}{comment.originTicketNumber && ` · From HD-${comment.originTicketNumber}`}</span>
                </div>
                <p>{comment.body}</p>
                <AttachmentLinks attachments={attachments.filter((attachment) => attachment.commentId === comment.id)} ticketId={ticket.apiId} workspace={workspace} onPreview={openAttachmentPreview} />
              </div>
            </article>
          ))}
          {!isLoading && comments.length === 0 && !loadError && <div className="conversation-empty">No replies yet. Add the first update below.</div>}
        </div>
      </section>

      {activity.length > 0 && <section className="panel ticket-activity-panel" aria-labelledby="ticket-activity-title">
        <div className="panel-heading ticket-activity-heading"><div><h2 id="ticket-activity-title">Activity</h2><p>Ticket history</p></div><span>{activity.length} {activity.length === 1 ? "event" : "events"}</span></div>
        <ol className="ticket-activity-list">
          {activity.map((event) => <li key={event.id}>
            <span className="ticket-activity-marker" aria-hidden="true" />
            <div className="ticket-activity-copy">
              <div className="ticket-activity-title-row"><strong>{activityTitle(event)}</strong><time dateTime={event.createdAt}>{formatDate(event.createdAt)}</time></div>
              <span className="ticket-activity-actor">{event.actorName}</span>
              {event.originTicketNumber && <span className="ticket-activity-actor">From HD-{event.originTicketNumber}</span>}
              {event.reason && <p>Reason: {event.reason}</p>}
            </div>
          </li>)}
        </ol>
      </section>}

      {workspace === "Requester" && isTicketRequester && currentStatus === "Closed" && satisfactionEnabled && <section className="panel satisfaction-panel" aria-labelledby="satisfaction-title">
        <div className="panel-heading satisfaction-heading"><div><h2 id="satisfaction-title">How was your support experience?</h2><p>Your rating is shared with the ticket’s assigned agents and administrators.</p></div></div>
        {feedbackSubmitted ? <div className="satisfaction-thanks" role="status"><Check size={16} /><span>Thank you. Your feedback has been submitted.</span></div> : <>
          <fieldset className="satisfaction-rating-field">
            <legend>Choose a rating from 1 to 5</legend>
            <div className="satisfaction-rating-options">
              {[1, 2, 3, 4, 5].map((rating) => <button key={rating} type="button" className={selectedRating >= rating ? "satisfaction-rating-selected" : ""} aria-label={`${rating} out of 5`} aria-pressed={selectedRating === rating} onClick={() => { setSelectedRating(rating); setFeedbackError(""); }}><Star size={20} fill={selectedRating >= rating ? "currentColor" : "none"} /></button>)}
            </div>
          </fieldset>
          <label className="form-field satisfaction-comment-field"><span>Comment (optional)</span><textarea rows={3} maxLength={1000} value={feedbackComment} onChange={(event) => setFeedbackComment(event.target.value)} placeholder="Tell us what went well or what could be better." /></label>
          {feedbackError && <div className="ticket-detail-error" role="alert">{feedbackError}</div>}
          <div className="satisfaction-footer"><small>One rating per ticket. Only assigned agents and admins can read your comment.</small><button type="button" className="primary-button" disabled={selectedRating === 0 || !ticket.apiId} onClick={() => { setFeedbackError(""); setIsConfirmingFeedback(true); }}><Star size={14} />Submit rating</button></div>
        </>}
      </section>}

      {workspace !== "Requester" && satisfactionFeedback && <section className="panel satisfaction-panel" aria-labelledby="satisfaction-result-title">
        <div className="panel-heading satisfaction-heading"><div><h2 id="satisfaction-result-title">Requester feedback</h2><p>Submitted {formatDate(satisfactionFeedback.createdAt)}</p></div><span className="satisfaction-result-rating"><Star size={14} fill="currentColor" />{satisfactionFeedback.rating}/5</span></div>
        {satisfactionFeedback.comment && <p className="satisfaction-result-comment">{satisfactionFeedback.comment}</p>}
      </section>}

      {isWaitingForReopen ? <section className="panel ticket-state-notice">
        <strong>{currentStatus === "Closed" && workspace === "Requester" ? "This ticket is closed." : `This ticket is ${currentStatus.toLowerCase()}.`}</strong>
        <p>{currentStatus === "Closed" && workspace === "Requester"
          ? isTicketRequester || !isAuthenticated ? "Start a new request if you need more help." : "Ask the ticket requester to start a new request if more help is needed."
          : workspace === "Requester" && !isTicketRequester ? "Only the ticket requester can reopen this request. Ask them or contact an agent if you need more help." : "Reopen the ticket before adding another reply."}</p>
        {currentStatus === "Closed" && workspace === "Requester" && (isTicketRequester || !isAuthenticated) && <button type="button" className="primary-button" onClick={onNewRequest}>New request</button>}
      </section> : isReadOnlyRequester ? <section className="panel ticket-state-notice">
        <strong>{isLoading ? "Checking your access…" : "You have View-Only access."}</strong>
        <p>{isLoading ? "Your ticket access is loading." : "You can review ticket details, public replies, and attachments. Ask an agent to change your access if you need to reply."}</p>
      </section> : <section className="panel reply-panel" aria-labelledby="reply-title">
        <div className="panel-heading reply-heading"><div><h2 id="reply-title">{canWriteInternalNote && isInternal ? "Add an internal note" : "Reply"}</h2><p>{canWriteInternalNote && isInternal ? "Only authorized staff can see this note." : "Your update will be added to the conversation."}</p></div></div>
        {canWriteInternalNote && canPublicReply && <div className="reply-mode-switch" role="group" aria-label="Reply visibility">
          <button type="button" className={!isInternal ? "reply-mode-active" : ""} onClick={() => setIsInternal(false)}>Reply to requester</button>
          <button type="button" className={isInternal ? "reply-mode-active reply-mode-internal" : ""} onClick={() => setIsInternal(true)}><LockKeyhole size={12} /> Internal note</button>
        </div>}
        <form className="reply-form" onSubmit={submitReply}>
          {canLoadSavedReplies && savedReplies.length > 0 && <label className="saved-reply-select"><MessageSquareText size={14} /><span className="sr-only">Insert a saved reply</span><select aria-label="Insert a saved reply" value="" onChange={(event) => appendSavedReply(event.target.value)}><option value="">Insert saved reply…</option>{savedReplies.map((reply) => <option key={reply.id} value={reply.id}>{reply.visibility === "internal" ? "Internal" : "Public"} · {reply.scope === "personal" ? "My" : "Org"} · {reply.name}</option>)}</select></label>}
          <label className="sr-only" htmlFor="ticket-reply">Write a reply</label>
          <textarea id="ticket-reply" rows={4} maxLength={10_000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder={isInternal ? "Write a private note for the IT team…" : "Write a reply…"} />
        {canUploadAttachment && <label className="attachment-button reply-attachment-button"><Paperclip size={14} />{selectedFiles.length ? selectedFiles.length + " file" + (selectedFiles.length === 1 ? "" : "s") + " selected" : "Add attachments"}<input ref={attachmentInput} type="file" multiple onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            if (files.length > 5) {
              setSendError("Choose no more than 5 files at a time.");
              event.target.value = "";
              return;
            }
            setSendError("");
            setSelectedFiles(files);
        }} /></label>}
          {selectedFiles.length > 0 && <ul className="selected-attachments">{selectedFiles.map((file, index) => <li key={file.name + "-" + file.lastModified + "-" + index}><span>{file.name}</span><small>{formatFileSize(file.size)}</small><button type="button" aria-label={"Remove " + file.name} onClick={() => {
            setSelectedFiles((current) => current.filter((_, fileIndex) => fileIndex !== index));
            if (attachmentInput.current) attachmentInput.current.value = "";
          }}>Remove</button></li>)}</ul>}
          <div className="reply-form-footer">
            <span className="reply-attachment-note">{selectedFiles.length ? "Files are stored with this ticket." : "Up to 5 files; size and type limits follow server settings."}</span>
            <button className="primary-button" type="submit" disabled={isSending || (!message.trim() && selectedFiles.length === 0)}><Send size={14} />{isSending ? "Sending…" : selectedFiles.length > 0 && !message.trim() ? "Upload files" : isInternal ? "Add note" : "Send reply"}</button>
          </div>
        </form>
      </section>}

      {isConfirmingInternalTemplate && <div className="modal-backdrop" role="presentation">
        <section className="request-modal satisfaction-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="internal-template-confirm-title">
          <div className="modal-header"><div><span className="modal-kicker">INTERNAL TEMPLATE</span><h2 id="internal-template-confirm-title">Send this as a public reply?</h2><p>This saved reply is marked for private notes, but the composer is set to reply to the requester.</p></div><button type="button" className="icon-button modal-close" onClick={() => setIsConfirmingInternalTemplate(false)} disabled={isSending} aria-label="Cancel public reply confirmation"><X size={18} /></button></div>
          <div className="modal-content satisfaction-confirm-copy"><small>Review the message before sending. Once sent, a public reply can be seen by the requester and ticket followers.</small></div>
          <div className="modal-actions"><button type="button" className="quiet-button" onClick={() => setIsConfirmingInternalTemplate(false)} disabled={isSending}>Go back</button><button type="button" className="primary-button" onClick={() => { setIsConfirmingInternalTemplate(false); void sendReply(true); }} disabled={isSending}>{isSending ? "Sending…" : "Send public reply"}</button></div>
        </section>
      </div>}

      {isConfirmingFeedback && <div className="modal-backdrop" role="presentation">
        <section className="request-modal satisfaction-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="satisfaction-confirm-title">
          <div className="modal-header"><div><span className="modal-kicker">CONFIRM FEEDBACK</span><h2 id="satisfaction-confirm-title">Submit this rating?</h2><p>You can submit only one rating for this ticket.</p></div><button type="button" className="icon-button modal-close" onClick={() => setIsConfirmingFeedback(false)} disabled={isSubmittingFeedback} aria-label="Cancel feedback submission"><X size={18} /></button></div>
          <div className="modal-content satisfaction-confirm-copy"><div className="satisfaction-result-rating"><Star size={16} fill="currentColor" />{selectedRating} out of 5</div>{feedbackComment.trim() && <p>{feedbackComment.trim()}</p>}<small>Your feedback will be visible to the assigned agents and administrators.</small></div>
          {feedbackError && <div className="ticket-detail-error" role="alert">{feedbackError}</div>}
          <div className="modal-actions"><button type="button" className="quiet-button" onClick={() => setIsConfirmingFeedback(false)} disabled={isSubmittingFeedback}>Go back</button><button type="button" className="primary-button" onClick={() => void submitSatisfactionFeedback()} disabled={isSubmittingFeedback}>{isSubmittingFeedback ? "Submitting…" : "Yes, submit rating"}</button></div>
        </section>
      </div>}

      {isEditingDetails && <div className="modal-backdrop" role="presentation">
        <section className="request-modal edit-ticket-modal" role="dialog" aria-modal="true" aria-labelledby="edit-ticket-title">
          <div className="modal-header"><div><span className="modal-kicker">TICKET DETAILS</span><h2 id="edit-ticket-title">Edit ticket details</h2><p>Changes are recorded for staff review.</p></div><button type="button" className="icon-button modal-close" onClick={() => setIsEditingDetails(false)} disabled={isSavingDetails} aria-label="Close edit form"><X size={18} /></button></div>
          <form id="edit-ticket-form" className="request-form" onSubmit={saveDetails}>
            <label className="form-field"><span>Title <b>*</b></span><input autoFocus required maxLength={120} value={editedTitle} onChange={(event) => setEditedTitle(event.target.value)} /></label>
            <div className="form-row">
              <label className="form-field"><span>Category <b>*</b></span><select required value={editedCategory} onChange={(event) => { setEditedCategory(event.target.value); setEditedCustomFieldValues({}); }}>{editableCategories.map((category) => <option key={category.key} value={category.key}>{category.name}</option>)}</select></label>
              <label className="form-field"><span>Priority <b>*</b></span><select required value={editedPriority} onChange={(event) => setEditedPriority(event.target.value)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
            </div>
            <FormFieldInputs fields={formCategories.find((form) => form.key === editedCategory)?.fields ?? []} values={editedCustomFieldValues} onChange={(key, value) => setEditedCustomFieldValues((current) => ({ ...current, [key]: value }))} />
            <label className="form-field"><span>Description <b>*</b></span><textarea required rows={4} maxLength={10_000} value={editedDescription} onChange={(event) => setEditedDescription(event.target.value)} /></label>
            <label className="form-field"><span>Edit reason <small>(optional)</small></span><textarea rows={2} maxLength={500} value={editReason} onChange={(event) => setEditReason(event.target.value)} placeholder="Why are these details being changed?" /></label>
            {detailsError && <div className="ticket-form-error" role="alert">{detailsError}</div>}
          </form>
          <div className="form-footer"><span>Current team: <strong>{ticket.team}</strong></span><div><button type="button" className="quiet-button" disabled={isSavingDetails} onClick={() => setIsEditingDetails(false)}>Cancel</button><button form="edit-ticket-form" type="submit" className="primary-button" disabled={isSavingDetails}><Check size={14} />{isSavingDetails ? "Saving…" : "Save changes"}</button></div></div>
        </section>
      </div>}

      {previewAttachment && ticket.apiId && <AttachmentPreview attachment={previewAttachment} ticketId={ticket.apiId} workspace={workspace} onClose={() => setPreviewAttachment(null)} returnFocusRef={previewTrigger} />}
    </div>
  );
}
