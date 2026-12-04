import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import {
  Bell, CheckCircle2, ChevronDown, ChevronRight,
  Command, HelpCircle,
  LogOut, Menu, Moon, MoreHorizontal, PanelLeft, Paperclip, Plus, Search, Send,
  Sun, X,
} from "lucide-react";
import { AuthScreen, type AuthView, type SignedInUser } from "./AuthScreen.js";
import { TicketDetail, type TicketSummary } from "./TicketDetail.js";
import { AdminSettingsPage } from "./AdminSettingsPage.js";
import { AdminFormsPage } from "./AdminFormsPage.js";
import { AdminPeoplePage } from "./AdminPeoplePage.js";
import { AdminRolesPage } from "./AdminRolesPage.js";
import { AdminTeamsPage } from "./AdminTeamsPage.js";
import { AdminSavedRepliesPage } from "./AdminSavedRepliesPage.js";
import { FormFieldInputs } from "./FormFieldInputs.js";
import { UuiIcon, type UuiIconName } from "./UuiIcon.js";
import { defaultTicketFormCategories, ticketFieldValuesToPayload, type TicketFormCategory } from "./ticket-forms.js";

type Workspace = "Requester" | "Agent" | "Admin";
type Priority = "Urgent" | "High" | "Normal" | "Low";
type TicketStatus = "New" | "In progress" | "Waiting on requester" | "Resolved" | "Closed" | "Cancelled";
type ThemePreference = "organization" | "light" | "dark";
type OrganizationBranding = { name: string; logoUrl: string | null; brandColor: string | null; defaultTheme: "light" | "dark" };

const defaultBranding: OrganizationBranding = { name: "HelpDesk", logoUrl: null, brandColor: null, defaultTheme: "light" };

type Ticket = TicketSummary & {
  requesterId?: string;
  isFollowing?: boolean;
  isCoAssignee?: boolean;
  attachmentName?: string;
  teamId?: string;
  assigneeId?: string | null;
  isPrimaryAssignee?: boolean;
};

type ApiTicket = {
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
  teamId: string;
  teamKey: string;
  teamName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  isPrimaryAssignee: boolean;
  isFollowing: boolean;
  isCoAssignee: boolean;
  customFields: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

type DashboardOverview = {
  summary: {
    open: number;
    waiting: number;
    unassigned: number;
    highPriority: number;
    resolvedToday: number;
    resolvedThisMonth: number;
    following: number;
  };
  volume: { date: string; created: number; resolved: number }[];
  priorities: { key: string; name: string; color: string; count: number }[];
  activity: { id: string; ticketNumber: string; title: string; actorName: string; eventKey: string; createdAt: string }[];
  teams: { id: string; name: string; openTickets: number; unassignedTickets: number; activeAgents: number }[];
  sla: null | {
    enabled: true;
    responseAtRisk: number;
    responseBreached: number;
    resolutionAtRisk: number;
    resolutionBreached: number;
    attentionTickets: {
      ticketId: string;
      ticketNumber: string;
      title: string;
      teamName: string;
      response: "at_risk" | "breached" | null;
      resolution: "at_risk" | "breached" | null;
    }[];
  };
};

const previewDashboard: DashboardOverview = {
  summary: { open: 48, waiting: 9, unassigned: 12, highPriority: 16, resolvedToday: 19, resolvedThisMonth: 62, following: 2 },
  volume: Array.from({ length: 30 }, (_, index) => ({
    date: new Date(Date.now() - (29 - index) * 86_400_000).toISOString().slice(0, 10),
    created: [2, 4, 3, 6, 5, 8, 4, 7, 9, 6, 10, 8, 11, 7, 13, 10, 12, 9, 15, 12, 14, 11, 17, 13, 16, 12, 19, 15, 20, 18][index] ?? 0,
    resolved: [1, 2, 2, 3, 4, 4, 3, 5, 6, 4, 7, 6, 7, 5, 8, 7, 9, 7, 10, 8, 9, 8, 12, 10, 12, 9, 13, 12, 14, 13][index] ?? 0,
  })),
  priorities: [
    { key: "urgent", name: "Urgent", color: "#d66a66", count: 4 },
    { key: "high", name: "High", color: "#d69b49", count: 12 },
    { key: "normal", name: "Normal", color: "#5796bf", count: 25 },
    { key: "low", name: "Low", color: "#8b78bd", count: 7 },
  ],
  activity: [
    { id: "preview-1", ticketNumber: "2839", title: "Replacement keyboard for front desk", actorName: "M. Chen", eventKey: "reply_added", createdAt: new Date(Date.now() - 12 * 60_000).toISOString() },
    { id: "preview-2", ticketNumber: "2836", title: "Projector has no audio in Room 204", actorName: "D. Patel", eventKey: "ticket_status_changed", createdAt: new Date(Date.now() - 36 * 60_000).toISOString() },
    { id: "preview-3", ticketNumber: "2841", title: "Laptop won't connect to Wi-Fi", actorName: "Jordan Lee", eventKey: "attachment_added", createdAt: new Date(Date.now() - 60 * 60_000).toISOString() },
  ],
  teams: [
    { id: "preview-team-1", name: "IT Support", openTickets: 31, unassignedTickets: 7, activeAgents: 4 },
    { id: "preview-team-2", name: "Business Apps", openTickets: 17, unassignedTickets: 5, activeAgents: 2 },
  ],
  sla: null,
};

const requesterPreviewDashboard: DashboardOverview = {
  ...previewDashboard,
  summary: { open: 3, waiting: 2, unassigned: 0, highPriority: 0, resolvedToday: 0, resolvedThisMonth: 0, following: 2 },
  activity: [
    { id: "requester-preview-1", ticketNumber: "2839", title: "Replacement keyboard for front desk", actorName: "M. Chen", eventKey: "reply_added", createdAt: new Date(Date.now() - 12 * 60_000).toISOString() },
    { id: "requester-preview-2", ticketNumber: "2835", title: "Monitor needed for home setup", actorName: "D. Patel", eventKey: "ticket_status_changed", createdAt: new Date(Date.now() - 36 * 60_000).toISOString() },
  ],
  teams: [],
};

const activityVerbs: Record<string, string> = {
  ticket_created: "created a ticket",
  ticket_status_changed: "changed the ticket status",
  ticket_details_changed: "updated ticket details",
  attachment_added: "added an attachment",
  ticket_followers_changed: "updated ticket followers",
  ticket_claimed: "claimed the ticket",
  ticket_assignment_changed: "updated the assignment",
  reply_added: "replied to the ticket",
  internal_note_added: "added an internal note",
  ticket_reopened: "reopened the ticket",
  ticket_auto_closed: "closed the ticket",
};

function dashboardMetrics(overview: DashboardOverview, workspace: Workspace) {
  if (workspace === "Requester") {
    return [
      { label: "Open requests", value: overview.summary.open, detail: "Requests you can access" },
      { label: "Waiting on you", value: overview.summary.waiting, detail: "Needs your reply" },
      { label: "Resolved this month", value: overview.summary.resolvedThisMonth, detail: "Since month start" },
      { label: "Following", value: overview.summary.following, detail: "Tickets you follow" },
    ];
  }
  if (workspace === "Admin") {
    return [
      { label: "Open tickets", value: overview.summary.open, detail: "Across the organization" },
      { label: "Unassigned", value: overview.summary.unassigned, detail: "Need an owner" },
      { label: "High or urgent", value: overview.summary.highPriority, detail: "Open tickets" },
      { label: "Resolved today", value: overview.summary.resolvedToday, detail: "Since midnight" },
    ];
  }
  return [
    { label: "Open tickets", value: overview.summary.open, detail: "In your team scope" },
    { label: "Unassigned team", value: overview.summary.unassigned, detail: "Ready to claim" },
    { label: "Waiting on requester", value: overview.summary.waiting, detail: "Needs a reply" },
    { label: "High or urgent", value: overview.summary.highPriority, detail: "Open tickets" },
  ];
}

function MetricCard({ label, value, detail }: { label: string; value: number | string; detail: string }) {
  return (
    <article className="metric-card">
      <div className="metric-label">{label}</div>
      <div className="metric-bottom">
        <strong>{value}</strong>
        <span className="metric-change">{detail}</span>
      </div>
    </article>
  );
}

function shortDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

function chartPath(values: number[], maxValue: number): string {
  if (values.length === 0) return "";
  return values.map((value, index) => {
    const x = values.length === 1 ? 290 : (index / (values.length - 1)) * 580;
    const y = 158 - (value / maxValue) * 140;
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");
}

function relativeTime(value: string): string {
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000));
  if (elapsedMinutes < 1) return "Just now";
  if (elapsedMinutes < 60) return `${elapsedMinutes} min ago`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `${elapsedHours} hr${elapsedHours === 1 ? "" : "s"} ago`;
  const elapsedDays = Math.floor(elapsedHours / 24);
  return elapsedDays === 1 ? "Yesterday" : `${elapsedDays} days ago`;
}

function fromApiTicket(ticket: ApiTicket): Ticket {
  const status = ticket.statusGroup === "waiting" ? "Waiting on requester" :
    ticket.statusGroup === "active" ? "In progress" :
      ticket.statusGroup === "resolved" ? "Resolved" :
        ticket.statusGroup === "closed" ? "Closed" :
          ticket.statusGroup === "cancelled" ? "Cancelled" : "New";
  const priority = ticket.priorityKey === "urgent" ? "Urgent" :
    ticket.priorityKey === "high" ? "High" :
      ticket.priorityKey === "low" ? "Low" : "Normal";
  const initials = ticket.requesterName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  return {
    id: `HD-${ticket.ticketNumber}`,
    subject: ticket.title,
    requester: ticket.requesterName,
    initials,
    team: ticket.teamName,
    teamId: ticket.teamId,
    apiId: ticket.id,
    priority,
    status,
    statusKey: ticket.statusKey,
    updated: relativeTime(ticket.updatedAt),
    assignee: ticket.assigneeName,
    assigneeId: ticket.assigneeId,
    isPrimaryAssignee: ticket.isPrimaryAssignee,
    category: ticket.categoryName,
    categoryKey: ticket.categoryKey,
    priorityKey: ticket.priorityKey,
    requesterId: ticket.requesterId,
    isFollowing: ticket.isFollowing,
    isCoAssignee: ticket.isCoAssignee,
    description: ticket.description,
    createdAt: ticket.createdAt,
    customFields: ticket.customFields,
  };
}

const startingTickets: Ticket[] = [
  { id: "HD-2841", subject: "Laptop won't connect to Wi-Fi", requester: "Avery Dawson", initials: "AD", team: "IT Support", priority: "High", status: "New", updated: "4 min ago", assignee: null, category: "Report an issue" },
  { id: "HD-2840", subject: "Access to the finance shared drive", requester: "Jordan Lee", initials: "JL", team: "Business Apps", priority: "Normal", status: "In progress", updated: "18 min ago", assignee: "M. Chen", category: "Software & access" },
  { id: "HD-2839", subject: "Replacement keyboard for front desk", requester: "Sam Rivera", initials: "SR", team: "IT Support", priority: "Low", status: "Waiting on requester", updated: "42 min ago", assignee: "You", category: "Equipment request" },
  { id: "HD-2838", subject: "VPN disconnects after waking from sleep", requester: "Morgan Ellis", initials: "ME", team: "IT Support", priority: "Urgent", status: "In progress", updated: "1 hr ago", assignee: "You", category: "Report an issue" },
  { id: "HD-2837", subject: "Install the latest PDF editor", requester: "Casey Brooks", initials: "CB", team: "Business Apps", priority: "Normal", status: "New", updated: "2 hrs ago", assignee: null, category: "Software & access" },
  { id: "HD-2836", subject: "Projector has no audio in Room 204", requester: "Taylor Kim", initials: "TK", team: "IT Support", priority: "High", status: "Resolved", updated: "3 hrs ago", assignee: "D. Patel", category: "General help" },
  { id: "HD-2835", subject: "Monitor needed for home setup", requester: "Alex Morgan", initials: "AM", team: "IT Support", priority: "Normal", status: "In progress", updated: "Yesterday", assignee: "You", category: "Equipment request" },
  { id: "HD-2834", subject: "Can't hear audio in video meetings", requester: "Alex Morgan", initials: "AM", team: "IT Support", priority: "Low", status: "Waiting on requester", updated: "Yesterday", assignee: "You", category: "Report an issue" },
];

const navByWorkspace: Record<Workspace, { title: string; links: { label: string; icon: UuiIconName }[] }[]> = {
  Requester: [
    { title: "MY WORK", links: [{ label: "My requests", icon: "ticket" }, { label: "Following", icon: "users" }] },
  ],
  Agent: [
    { title: "FAVORITES", links: [{ label: "Overview", icon: "home" }, { label: "Assigned to me", icon: "userCheck" }, { label: "Unassigned team", icon: "inbox" }, { label: "Waiting on requester", icon: "clock" }] },
    { title: "WORKSPACE", links: [{ label: "All team tickets", icon: "layers" }] },
    { title: "MY TOOLS", links: [{ label: "My saved replies", icon: "mail" }] },
  ],
  Admin: [
    { title: "OVERVIEW", links: [{ label: "Overview", icon: "home" }, { label: "All tickets", icon: "inbox" }] },
    { title: "ADMINISTRATION", links: [{ label: "People & roles", icon: "users" }, { label: "Roles & permissions", icon: "userCheck" }, { label: "Teams & routing", icon: "building" }, { label: "Forms & categories", icon: "fileAttachment" }, { label: "Saved replies", icon: "mail" }, { label: "Settings", icon: "settings" }] },
    { title: "MY TOOLS", links: [{ label: "My saved replies", icon: "mail" }] },
  ],
};

const workspacePermissions: Record<Workspace, string> = {
  Requester: "tickets.view_own",
  Agent: "tickets.view_team",
  Admin: "tickets.view_all",
};

const fallbackRolePermissions: Record<string, string[]> = {
  requester: ["tickets.view_own"],
  agent: ["tickets.view_team"],
  admin: ["tickets.view_all"],
};

function userHasPermission(user: SignedInUser, permission: string): boolean {
  const effective = user.permissions ?? user.roles.flatMap((role) => fallbackRolePermissions[role] ?? []);
  return effective.includes(permission);
}

function userCanUseWorkspace(user: SignedInUser, workspace: Workspace): boolean {
  return userHasPermission(user, workspacePermissions[workspace]);
}

function PriorityBadge({ priority }: { priority: Priority }) {
  return <span className={"priority-badge priority-" + priority.toLowerCase()}>{priority}</span>;
}

function StatusLabel({ status }: { status: TicketStatus }) {
  return <span className={"status-label status-" + status.toLowerCase().replaceAll(" ", "-")}>{status}</span>;
}

function App() {
  const [authView, setAuthView] = useState<AuthView>("loading");
  const [setupAvailable, setSetupAvailable] = useState(false);
  const invitationFromUrl = useRef<string | null>(new URLSearchParams(window.location.search).get("invitation"));
  const passwordResetFromUrl = useRef<string | null>(new URLSearchParams(window.location.search).get("passwordReset"));
  const [invitationToken, setInvitationToken] = useState<string | null>(null);
  const [passwordResetToken, setPasswordResetToken] = useState<string | null>(null);
  const [authCheck, setAuthCheck] = useState(0);
  const [currentUser, setCurrentUser] = useState<SignedInUser | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>("Agent");
  const [activeNav, setActiveNav] = useState("Overview");
  const [darkMode, setDarkMode] = useState(false);
  const [branding, setBranding] = useState<OrganizationBranding>(defaultBranding);
  const [isThemeMenuOpen, setIsThemeMenuOpen] = useState(false);
  const [themeSaveError, setThemeSaveError] = useState("");
  const [previewThemePreference, setPreviewThemePreference] = useState<ThemePreference>("organization");
  const [tickets, setTickets] = useState(startingTickets);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketDataError, setTicketDataError] = useState("");
  const [isTicketListLoading, setIsTicketListLoading] = useState(false);
  const [dashboardData, setDashboardData] = useState<DashboardOverview | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [isDashboardLoading, setIsDashboardLoading] = useState(false);
  const [dashboardRetry, setDashboardRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [ticketPage, setTicketPage] = useState(1);
  const [isNewTicketOpen, setIsNewTicketOpen] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("report_issue");
  const [priority, setPriority] = useState<Priority>("Normal");
  const [description, setDescription] = useState("");
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState("");
  const [ticketFormCategories, setTicketFormCategories] = useState(defaultTicketFormCategories);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [ticketFormError, setTicketFormError] = useState("");
  const [isCreatingTicket, setIsCreatingTicket] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const isApplePlatform = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
  const searchShortcutModifier = isApplePlatform ? "⌘" : "Ctrl";

  useEffect(() => {
    if (!isNewTicketOpen || isCreatingTicket) return;
    function closeRequestOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeNewTicketForm();
    }
    document.addEventListener("keydown", closeRequestOnEscape);
    return () => document.removeEventListener("keydown", closeRequestOnEscape);
  }, [isNewTicketOpen, isCreatingTicket]);

  useEffect(() => {
    function focusSearch(event: globalThis.KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      const search = searchRef.current;
      if (!search || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && target !== search &&
          (target.isContentEditable || target.matches("input, textarea, select"))) return;
      event.preventDefault();
      search.focus();
    }

    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/branding", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Organization branding is unavailable.");
        const payload = await response.json() as { branding: OrganizationBranding };
        if (active) setBranding(payload.branding);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const preference = currentUser?.themePreference ?? previewThemePreference;
    const theme = preference === "organization" ? branding.defaultTheme : preference;
    setDarkMode(theme === "dark");
  }, [branding.defaultTheme, currentUser?.themePreference, previewThemePreference]);

  useEffect(() => {
    let active = true;
    const forceAuthPreview = import.meta.env.DEV ? new URLSearchParams(window.location.search).get("auth") : null;

    async function checkWorkspace() {
      const invitation = invitationFromUrl.current;
      if (invitation) {
        setInvitationToken(invitation);
        const cleanedUrl = new URL(window.location.href);
        cleanedUrl.searchParams.delete("invitation");
        window.history.replaceState(window.history.state, "", `${cleanedUrl.pathname}${cleanedUrl.search}${cleanedUrl.hash}`);
        setAuthView("accept-invitation");
        return;
      }

      const passwordReset = passwordResetFromUrl.current;
      if (passwordReset) {
        setPasswordResetToken(passwordReset);
        const cleanedUrl = new URL(window.location.href);
        cleanedUrl.searchParams.delete("passwordReset");
        window.history.replaceState(window.history.state, "", `${cleanedUrl.pathname}${cleanedUrl.search}${cleanedUrl.hash}`);
        setAuthView("reset-password");
        return;
      }

      if (forceAuthPreview === "setup") {
        setSetupAvailable(true);
        setAuthView("setup");
        return;
      }
      if (forceAuthPreview === "sign-in") {
        setAuthView("sign-in");
        return;
      }

      try {
        const setupResponse = await fetch("/api/setup/status", { credentials: "same-origin" });
        if (!setupResponse.ok) throw new Error("Setup status unavailable");
        const setup = await setupResponse.json() as { required: boolean; available: boolean };
        if (!active) return;
        setSetupAvailable(setup.available);
        if (setup.required) {
          setAuthView(setup.available ? "setup" : "setup-disabled");
          return;
        }

        const userResponse = await fetch("/api/auth/me", { credentials: "same-origin" });
        if (userResponse.ok) {
          const result = await userResponse.json() as { user: SignedInUser };
          if (!active) return;
          acceptUser(result.user);
        } else if (userResponse.status === 401) {
          setAuthView("sign-in");
        } else {
          throw new Error("Account status unavailable");
        }
      } catch {
        if (!active) return;
        setAuthView(import.meta.env.DEV ? "workspace" : "offline");
      }
    }

    void checkWorkspace();
    return () => { active = false; };
  }, [authCheck]);

  useEffect(() => {
    if (!currentUser) {
      setTicketFormCategories(defaultTicketFormCategories);
      return;
    }
    let active = true;
    fetch("/api/forms", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Request forms could not be loaded.");
        const payload = await response.json() as { categories: TicketFormCategory[] };
        if (active && payload.categories.length) {
          setTicketFormCategories(payload.categories);
          const available = payload.categories.filter((category) => category.isActive && category.teamIsActive);
          setCategory((current) => available.some((category) => category.key === current) ? current : available[0]?.key ?? current);
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser || authView !== "workspace") return;
    let active = true;
    setIsTicketListLoading(true);
    setTicketDataError("");
    setTickets([]);

    fetch(`/api/tickets?workspace=${workspace.toLowerCase()}`, { credentials: "same-origin" })
      .then(async (response) => {
        if (response.status === 401) {
          if (active) {
            setCurrentUser(null);
            setAuthView("sign-in");
          }
          return;
        }
        if (!response.ok) throw new Error("Tickets could not be loaded. Check your access and database connection.");
        const payload = await response.json() as { tickets: ApiTicket[] };
        if (active) setTickets(payload.tickets.map(fromApiTicket));
      })
      .catch((error: unknown) => {
        if (!active) return;
        setTicketDataError(error instanceof Error ? error.message : "Tickets could not be loaded.");
      })
      .finally(() => {
        if (active) setIsTicketListLoading(false);
      });

    return () => { active = false; };
  }, [authView, currentUser, workspace]);

  useEffect(() => {
    const ticketId = new URLSearchParams(window.location.search).get("ticket");
    if (!ticketId || !currentUser || authView !== "workspace" || workspace !== "Requester") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("ticket");
    window.history.replaceState({}, "", url);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ticketId)) return;
    let active = true;
    fetch(`/api/tickets/${encodeURIComponent(ticketId)}?workspace=requester`, { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("That ticket is not available in your requester account.");
        const payload = await response.json() as { ticket: ApiTicket };
        return fromApiTicket(payload.ticket);
      })
      .then((ticket) => {
        if (!active) return;
        setTickets((current) => current.some((item) => item.apiId === ticket.apiId)
          ? current.map((item) => item.apiId === ticket.apiId ? ticket : item)
          : [ticket, ...current]);
        setActiveNav("My requests");
        setSelectedTicketId(ticket.id);
      })
      .catch((error: unknown) => {
        if (active) setTicketDataError(error instanceof Error ? error.message : "The linked ticket is unavailable.");
      });
    return () => { active = false; };
  }, [authView, currentUser, workspace]);

  useEffect(() => {
    if (!currentUser || authView !== "workspace") {
      setDashboardData(null);
      setDashboardError("");
      setIsDashboardLoading(false);
      return;
    }

    let active = true;
    setDashboardData(null);
    setDashboardError("");
    setIsDashboardLoading(true);
    fetch(`/api/dashboard?workspace=${workspace.toLowerCase()}`, { credentials: "same-origin" })
      .then(async (response) => {
        if (response.status === 401) {
          if (active) {
            setCurrentUser(null);
            setAuthView("sign-in");
          }
          return;
        }
        if (!response.ok) throw new Error("The overview could not be loaded. Check your access and database connection.");
        const payload = await response.json() as DashboardOverview;
        if (active) setDashboardData(payload);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setDashboardError(error instanceof Error ? error.message : "The overview could not be loaded.");
      })
      .finally(() => {
        if (active) setIsDashboardLoading(false);
      });

    return () => { active = false; };
  }, [authView, currentUser, dashboardRetry, workspace]);

  function acceptUser(user: SignedInUser) {
    invitationFromUrl.current = null;
    passwordResetFromUrl.current = null;
    setInvitationToken(null);
    setPasswordResetToken(null);
    setCurrentUser(user);
    setPreviewThemePreference("organization");
    if (user.mustChangePassword) {
      setAuthView("change-password");
      return;
    }
    const allowed: Workspace[] = [];
    if (userCanUseWorkspace(user, "Requester")) allowed.push("Requester");
    if (userCanUseWorkspace(user, "Agent")) allowed.push("Agent");
    if (userCanUseWorkspace(user, "Admin")) allowed.push("Admin");
    const hasTicketLink = Boolean(new URLSearchParams(window.location.search).get("ticket"));
    const initialWorkspace = hasTicketLink && allowed.includes("Requester")
      ? "Requester"
      : allowed.includes("Admin") ? "Admin" : allowed.includes("Agent") ? "Agent" : "Requester";
    setWorkspace(initialWorkspace);
    setActiveNav(initialWorkspace === "Requester" ? "My requests" : "Overview");
    setAuthView("workspace");
  }

  const visibleTickets = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const availableTickets = currentUser ? tickets : tickets.filter((ticket) => {
      if (workspace === "Requester") {
        return ticket.requester === "Alex Morgan" || ticket.id === "HD-2839" || ticket.id === "HD-2835";
      }
      if (workspace === "Agent") return ticket.team === "IT Support" || ticket.assignee === "You";
      return true;
    });
    return availableTickets.filter((ticket) => {
      const matchesQuery = normalizedQuery.length === 0 || [ticket.id, ticket.subject, ticket.requester, ticket.category].some((field) => field.toLowerCase().includes(normalizedQuery));
      const matchesNav = (() => {
        if (activeNav === "Assigned to me") return currentUser ? ticket.assignee === currentUser.displayName || ticket.isCoAssignee === true : ticket.assignee === "You";
        if (activeNav === "Unassigned team") return ticket.assignee === null;
        if (activeNav === "Waiting on requester") return ticket.status === "Waiting on requester";
        if (activeNav === "My requests") return currentUser ? ticket.requesterId === currentUser.id : ticket.requester === "Alex Morgan";
        if (activeNav === "Following") return currentUser ? ticket.isFollowing === true : ticket.id === "HD-2839" || ticket.id === "HD-2835";
        if (activeNav === "High priority") return ticket.priority === "High" || ticket.priority === "Urgent";
        if (activeNav === "Urgent") return ticket.priority === "Urgent";
        return true;
      })();
      return matchesQuery && matchesNav;
    });
  }, [activeNav, currentUser, query, tickets, workspace]);

  const ticketsPerPage = 6;
  const ticketPageCount = Math.max(1, Math.ceil(visibleTickets.length / ticketsPerPage));
  const currentTicketPage = Math.min(ticketPage, ticketPageCount);
  const ticketPageStart = (currentTicketPage - 1) * ticketsPerPage;
  const pageTickets = visibleTickets.slice(ticketPageStart, ticketPageStart + ticketsPerPage);
  const displayedTicketStart = visibleTickets.length === 0 ? 0 : ticketPageStart + 1;
  const displayedTicketEnd = Math.min(ticketPageStart + ticketsPerPage, visibleTickets.length);
  const pageWindowStart = Math.max(1, Math.min(currentTicketPage - 1, ticketPageCount - 2));
  const visiblePageNumbers = Array.from(
    { length: Math.min(ticketPageCount, 3) },
    (_, index) => pageWindowStart + index,
  );

  useEffect(() => {
    setTicketPage(1);
  }, [activeNav, query, workspace]);

  useEffect(() => {
    setTicketPage((page) => Math.min(page, Math.max(1, Math.ceil(visibleTickets.length / ticketsPerPage))));
  }, [ticketsPerPage, visibleTickets.length]);

  const pageHeading = activeNav === "Overview" ? "Overview" : activeNav;
  const pageDescriptionByNav: Record<string, string> = {
    Overview: workspace === "Requester"
      ? "Keep track of your requests and replies."
      : workspace === "Admin"
        ? "Your support operation at a glance."
        : "Here’s what’s happening across your support team.",
    "My requests": "Keep track of your requests and replies.",
    Following: "Tickets you follow and their latest updates.",
    "Assigned to me": "Tickets assigned to you or where you are a co-assignee.",
    "Unassigned team": "Requests waiting in your team’s shared queue.",
    "Waiting on requester": "Tickets paused while the requester replies.",
    "All team tickets": "Requests visible to your team.",
    "All tickets": "Review and manage requests across the organization.",
    "High priority": "High and urgent requests that need attention.",
    Urgent: "Urgent requests that need attention now.",
    "People & roles": "Manage who can access HelpDesk and the roles they hold.",
    "Roles & permissions": "Control what each role can view and do.",
    "Teams & routing": "Organize agents and route requests to the right teams.",
    "Forms & categories": "Customize the request forms and categories employees use.",
    "Saved replies": "Create reusable responses for your support team.",
    "My saved replies": "Manage your personal shortcuts for common responses.",
    Settings: "Set organization defaults for branding, notifications, and ticket workflows.",
  };
  const pageDescription = pageDescriptionByNav[activeNav] ?? "Manage your IT support workspace.";
  const isOverviewPage = workspace === "Requester" ? activeNav === "My requests" : activeNav === "Overview";
  const overview = currentUser ? dashboardData : workspace === "Requester" ? requesterPreviewDashboard : previewDashboard;
  const unassignedCount = overview?.summary.unassigned ?? 0;
  const overviewMetrics = overview ? dashboardMetrics(overview, workspace) : [];
  const volumeMaximum = Math.max(4, ...((overview?.volume ?? []).flatMap((day) => [day.created, day.resolved])));
  // Five axis labels create four intervals, so keep the maximum divisible by four.
  const chartAxisMaximum = Math.ceil(volumeMaximum / 4) * 4;
  const createdPath = chartPath((overview?.volume ?? []).map((day) => day.created), chartAxisMaximum);
  const resolvedPath = chartPath((overview?.volume ?? []).map((day) => day.resolved), chartAxisMaximum);
  const areaBaselineX = overview?.volume.length === 1 ? 290 : 580;
  const areaStartX = overview?.volume.length === 1 ? 290 : 0;
  const createdAreaPath = createdPath ? `${createdPath} L${areaBaselineX} 160 L${areaStartX} 160 Z` : "";
  const chartTicks = [0, 1, 2, 3, 4].map((step) => Math.round(chartAxisMaximum * (4 - step) / 4));
  const volumeLabels = (overview?.volume ?? []).filter((_, index, days) => [0, Math.round((days.length - 1) / 4), Math.round((days.length - 1) / 2), Math.round((days.length - 1) * 3 / 4), days.length - 1].includes(index));
  const priorityMaximum = Math.max(1, ...((overview?.priorities ?? []).map((item) => item.count)));
  const hasVolume = (overview?.volume ?? []).some((day) => day.created > 0 || day.resolved > 0);
  const railActivity = currentUser ? dashboardData?.activity ?? [] : workspace === "Requester" ? requesterPreviewDashboard.activity : previewDashboard.activity;
  const railTeams = currentUser ? dashboardData?.teams ?? [] : workspace === "Requester" ? [] : previewDashboard.teams;
  const selectedThemePreference = currentUser?.themePreference ?? previewThemePreference;
  const brandAccentStyle = branding.brandColor ? { "--brand-accent": branding.brandColor } as CSSProperties : undefined;
  const adminPermissionByLink: Record<string, string | string[]> = {
    "People & roles": "admin.people",
    "Roles & permissions": "admin.roles",
    "Teams & routing": "admin.teams",
    "Forms & categories": "admin.forms",
    "Saved replies": "admin.saved_replies",
    "My saved replies": "tickets.reply",
    Settings: ["admin.settings", "admin.branding"],
  };
  const baseNavGroups = navByWorkspace[workspace];
  const navGroups = baseNavGroups.map((group) => ({
    ...group,
    links: group.links.filter((link) => {
      const required = adminPermissionByLink[link.label];
      const permissions = Array.isArray(required) ? required : required ? [required] : [];
      return permissions.length === 0 || !currentUser || permissions.some((permission) => userHasPermission(currentUser, permission));
    }),
  })).filter((group) => group.links.length > 0);
  const activeTicketFormCategories = ticketFormCategories.filter((option) => option.isActive && option.teamIsActive);
  const selectedCategory = activeTicketFormCategories.find((option) => option.key === category)
    ?? activeTicketFormCategories[0]
    ?? defaultTicketFormCategories[0]!;
  const selectedTicket = selectedTicketId ? tickets.find((ticket) => ticket.id === selectedTicketId) ?? null : null;
  const profileName = currentUser?.displayName ?? "Alex Morgan";
  const profileInitials = profileName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const workspaceChoices: Workspace[] = currentUser
    ? (["Requester", "Agent", "Admin"] as const).filter((role) => userCanUseWorkspace(currentUser, role))
    : ["Requester", "Agent", "Admin"];
  const canCreateTicket = !currentUser || (workspace !== "Agent" && userHasPermission(currentUser, "tickets.create"));

  async function chooseThemePreference(preference: ThemePreference) {
    setThemeSaveError("");
    setIsThemeMenuOpen(false);
    const previousPreference = currentUser?.themePreference ?? previewThemePreference;
    const previousTheme = previousPreference === "organization" ? branding.defaultTheme : previousPreference;
    const nextTheme = preference === "organization" ? branding.defaultTheme : preference;
    setDarkMode(nextTheme === "dark");

    if (!currentUser) {
      setPreviewThemePreference(preference);
      return;
    }

    try {
      const response = await fetch("/api/auth/theme-preference", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ themePreference: preference }),
      });
      if (!response.ok) throw new Error("Your appearance preference could not be saved.");
      setCurrentUser((user) => user ? { ...user, themePreference: preference } : user);
    } catch {
      setDarkMode(previousTheme === "dark");
      setThemeSaveError("Could not save the appearance preference. Try again.");
      setIsThemeMenuOpen(true);
    }
  }

  function changeWorkspace(nextWorkspace: Workspace) {
    if (currentUser && !userCanUseWorkspace(currentUser, nextWorkspace)) return;
    setWorkspace(nextWorkspace);
    setSelectedTicketId(null);
    setActiveNav(nextWorkspace === "Requester" ? "My requests" : "Overview");
    setIsMobileNavOpen(false);
  }

  function markTicketUpdated(ticketId: string, updates: Partial<Pick<TicketSummary, "status" | "statusKey" | "assignee" | "team" | "teamId" | "assigneeId" | "isPrimaryAssignee" | "subject" | "description" | "category" | "categoryKey" | "priority" | "priorityKey" | "customFields">> = {}) {
    setTickets((current) => current.map((ticket) => ticket.id === ticketId
      ? { ...ticket, updated: "Just now", ...updates }
      : ticket));
    setDashboardRetry((value) => value + 1);
  }

  function resetNewTicketDraft() {
    setSubject("");
    setCategory(activeTicketFormCategories[0]?.key ?? "report_issue");
    setPriority("Normal");
    setDescription("");
    setAttachmentFiles([]);
    setCustomFieldValues({});
    setTicketFormError("");
  }

  function openNewTicketForm() {
    if (isCreatingTicket) return;
    resetNewTicketDraft();
    setAttachmentNotice("");
    setIsNewTicketOpen(true);
  }

  function closeNewTicketForm() {
    if (isCreatingTicket) return;
    resetNewTicketDraft();
    setIsNewTicketOpen(false);
  }

  async function createTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTicketFormError("");
    if (activeTicketFormCategories.length === 0) {
      setTicketFormError("No active request categories are available. Ask an administrator to activate a category and assign it to an active team.");
      return;
    }
    const customFields = ticketFieldValuesToPayload(selectedCategory.fields, customFieldValues);

    if (currentUser) {
      setIsCreatingTicket(true);
      try {
        const response = await fetch("/api/tickets", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workspace: workspace.toLowerCase(),
            title: subject.trim(),
            description: description.trim(),
            categoryKey: selectedCategory.key,
            priorityKey: priority.toLowerCase(),
            customFields,
          }),
        });
        const payload = await response.json().catch(() => null) as { ticket?: ApiTicket; message?: string | string[] } | null;
        if (!response.ok) {
          const message = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
          throw new Error(message || "The ticket could not be created. Try again.");
        }
        if (!payload?.ticket) throw new Error("The server returned an incomplete ticket response.");
        const newTicket = fromApiTicket(payload.ticket);
        setTickets((current) => [newTicket, ...current]);
        setDashboardRetry((value) => value + 1);
        setActiveNav(workspace === "Requester" ? "My requests" : workspace === "Admin" ? "All tickets" : "Unassigned team");
        let nextAttachmentNotice = "";
        if (attachmentFiles.length > 0) {
          const formData = new FormData();
          formData.append("workspace", workspace.toLowerCase());
          attachmentFiles.forEach((file) => formData.append("files", file));
          try {
            const attachmentResponse = await fetch(`/api/tickets/${encodeURIComponent(newTicket.apiId!)}/attachments`, {
              method: "POST",
              credentials: "same-origin",
              body: formData,
            });
            const attachmentPayload = await attachmentResponse.json().catch(() => null) as { message?: string | string[] } | null;
            if (!attachmentResponse.ok) {
              const message = Array.isArray(attachmentPayload?.message) ? attachmentPayload.message.join(" ") : attachmentPayload?.message;
              throw new Error(message || "The files could not be uploaded.");
            }
          } catch (error) {
            const detail = error instanceof Error ? error.message : "The files could not be uploaded.";
            nextAttachmentNotice = `Your ticket was created, but the files were not attached: ${detail} Add them below and retry.`;
          }
        }
        setAttachmentNotice(nextAttachmentNotice);
        setSelectedTicketId(newTicket.id);
        resetNewTicketDraft();
        setIsNewTicketOpen(false);
      } catch (error) {
        setTicketFormError(error instanceof Error ? error.message : "The ticket could not be created. Try again.");
      } finally {
        setIsCreatingTicket(false);
      }
      return;
    }

    const nextNumber = Math.max(0, ...tickets.map((ticket) => Number(ticket.id.replace("HD-", "")))) + 1;
    const newTicket: Ticket = {
      id: "HD-" + nextNumber,
      subject: subject.trim(),
      requester: "Alex Morgan",
      initials: "AM",
      team: selectedCategory.teamName,
      priority,
      status: "New",
      updated: "Just now",
      assignee: null,
      category: selectedCategory.name,
      description: description.trim(),
      customFields,
      attachmentName: attachmentFiles.map((file) => file.name).join(", "),
    };
    setTickets((current) => [newTicket, ...current]);
    setActiveNav(workspace === "Requester" ? "My requests" : workspace === "Admin" ? "All tickets" : "Unassigned team");
    resetNewTicketDraft();
    setIsNewTicketOpen(false);
  }

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") searchRef.current?.blur();
  }

  async function signOut() {
    await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    setCurrentUser(null);
    setAuthView("sign-in");
  }

  if (authView !== "workspace") {
    return <AuthScreen view={authView} invitationToken={invitationToken} passwordResetToken={passwordResetToken} darkMode={darkMode} organizationName={branding.name} logoUrl={branding.logoUrl} brandColor={branding.brandColor} onToggleTheme={() => setDarkMode((value) => !value)} onAuthenticated={acceptUser} onRetry={() => { setAuthView("loading"); setAuthCheck((value) => value + 1); }} onRequestPasswordReset={() => setAuthView("request-password-reset")} onGoToSignIn={() => { setPasswordResetToken(null); passwordResetFromUrl.current = null; setAuthView("sign-in"); }} setupAvailable={setupAvailable} />;
  }

  return (
    <div className={"app-shell " + (darkMode ? "theme-dark" : "theme-light")} style={brandAccentStyle}>
      {isMobileNavOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setIsMobileNavOpen(false)} />}

      <aside className={"sidebar " + (isMobileNavOpen ? "sidebar-open" : "")} aria-label="Main navigation">
        <div className="brand-row">
          {branding.logoUrl ? <img className="organization-logo" src={branding.logoUrl} alt="" referrerPolicy="no-referrer" /> : <div className="brand-mark" aria-hidden="true" style={branding.brandColor ? { outlineColor: branding.brandColor } : undefined}><span /></div>}
          <span className="brand-name">{branding.name}</span>
          <button className="icon-button sidebar-collapse" aria-label="Collapse navigation"><PanelLeft size={17} strokeWidth={1.7} /></button>
          <button className="icon-button mobile-close" aria-label="Close navigation" onClick={() => setIsMobileNavOpen(false)}><X size={18} /></button>
        </div>

        <div className="profile-switcher">
          <div className="user-avatar user-avatar-sky">{profileInitials}</div>
          <div className="profile-copy"><strong>{profileName}</strong><span>{workspace === "Admin" ? "Organization admin" : "IT Support"}</span></div>
          <ChevronDown size={15} className="profile-chevron" />
        </div>

        <div className="nav-scroll">
          <div className="nav-group">
            <div className="nav-section-label">WORKSPACE</div>
            <label className="workspace-select-wrap">
              <span className="sr-only">Active workspace</span>
              <select value={workspace} onChange={(event) => changeWorkspace(event.target.value as Workspace)} aria-label="Switch workspace">
                {workspaceChoices.map((choice) => <option key={choice} value={choice}>{choice === "Requester" ? "My Requests" : `${choice} Workspace`}</option>)}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </label>
          </div>

          {navGroups.map((group) => (
            <div className="nav-group" key={group.title}>
              <div className="nav-section-label">{group.title}</div>
              <div className="nav-links">
                {group.links.map(({ label, icon }) => (
                  <button className={"nav-link " + (activeNav === label ? "nav-link-active" : "")} key={label} onClick={() => {
                    setActiveNav(label);
                    setSelectedTicketId(null);
                    setIsMobileNavOpen(false);
                  }}>
                    <UuiIcon name={icon} size={16} />
                    <span>{label}</span>
                    {label === "Unassigned team" && unassignedCount > 0 && <span className="nav-count">{unassignedCount}</span>}
                  </button>
                ))}
              </div>
            </div>
          ))}

          {workspace !== "Requester" && (
            <div className="nav-group nav-group-spaced">
              <div className="nav-section-label">SAVED VIEWS</div>
              <button className="nav-link" onClick={() => setActiveNav("High priority")}><span className="nav-dot nav-dot-blue" /> High priority</button>
              <button className="nav-link" onClick={() => setActiveNav("Urgent")}><span className="nav-dot nav-dot-red" /> Urgent
              </button>
            </div>
          )}
        </div>

        <div className="sidebar-footer">
          <button className="nav-link"><HelpCircle size={16} strokeWidth={1.7} /><span>Help center</span></button>
          <div className="sidebar-build-label">HelpDesk · v0.1 preview</div>
        </div>
      </aside>

      <section className="workspace-column">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setIsMobileNavOpen(true)}><Menu size={19} /></button>
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={13} /><strong>{workspace === "Requester" ? "My Requests" : workspace === "Admin" ? "Admin Workspace" : "Agent Workspace"}</strong></div>
          <div className="topbar-actions">
            <label className="search-box">
              <Search size={16} strokeWidth={1.8} />
              <input ref={searchRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={handleSearchKey} placeholder="Search tickets" aria-label="Search tickets" aria-keyshortcuts={isApplePlatform ? "Meta+K" : "Control+K"} />
              <kbd aria-label={`Shortcut ${searchShortcutModifier} K`}>{isApplePlatform ? <Command size={11} /> : <span>{searchShortcutModifier}</span>} K</kbd>
            </label>
            <div className="theme-control">
              <button className="icon-button theme-toggle" aria-label="Appearance settings" aria-expanded={isThemeMenuOpen} onClick={() => { setIsThemeMenuOpen((value) => !value); setThemeSaveError(""); }}>{darkMode ? <Sun size={17} strokeWidth={1.7} /> : <Moon size={17} strokeWidth={1.7} />}</button>
              {isThemeMenuOpen && <div className="theme-menu" role="group" aria-label="Theme preference">
                <strong>Appearance</strong>
                <button type="button" className="theme-option" aria-pressed={selectedThemePreference === "organization"} onClick={() => void chooseThemePreference("organization")}><span>Organization default</span><small>{branding.defaultTheme === "dark" ? "Dark" : "Light"}</small></button>
                <button type="button" className="theme-option" aria-pressed={selectedThemePreference === "light"} onClick={() => void chooseThemePreference("light")}><span>Light</span>{selectedThemePreference === "light" && <CheckCircle2 size={14} />}</button>
                <button type="button" className="theme-option" aria-pressed={selectedThemePreference === "dark"} onClick={() => void chooseThemePreference("dark")}><span>Dark</span>{selectedThemePreference === "dark" && <CheckCircle2 size={14} />}</button>
                {themeSaveError && <p className="theme-menu-error" role="alert">{themeSaveError}</p>}
              </div>}
            </div>
            <button className="icon-button topbar-help" aria-label="Help"><HelpCircle size={17} strokeWidth={1.7} /></button>
            <button className="icon-button topbar-notifications" aria-label="Notifications"><Bell size={17} strokeWidth={1.7} /><span className="notification-dot" /></button>
            {currentUser && <button className="signout-button" onClick={() => void signOut()} aria-label={`Sign out ${profileName}`}><LogOut size={14} /><span>Sign out</span></button>}
            <button className="topbar-avatar user-avatar user-avatar-sky" aria-label="Account menu">{profileInitials}</button>
          </div>
        </header>

        <main className="main-content">
          {selectedTicket ? (
            <TicketDetail
              ticket={selectedTicket}
              workspace={workspace}
              isAuthenticated={Boolean(currentUser)}
              permissions={currentUser?.permissions ?? []}
              userId={currentUser?.id ?? ""}
              userName={profileName}
              onBack={() => { setAttachmentNotice(""); setSelectedTicketId(null); }}
              onUpdated={(updates) => markTicketUpdated(selectedTicket.id, updates)}
              onNewRequest={() => { setSelectedTicketId(null); openNewTicketForm(); }}
              attachmentNotice={attachmentNotice}
              formCategories={ticketFormCategories}
            />
          ) : activeNav === "Settings" ? <>
            <AdminSettingsPage onBrandingUpdated={setBranding} canManageSettings={!currentUser || userHasPermission(currentUser, "admin.settings")} canManageBranding={!currentUser || userHasPermission(currentUser, "admin.branding")} />
          </> : activeNav === "Forms & categories" ? <>
            <AdminFormsPage />
          </> : activeNav === "People & roles" ? <>
            <AdminPeoplePage />
          </> : activeNav === "Roles & permissions" ? <>
            <AdminRolesPage />
          </> : activeNav === "Teams & routing" ? <>
            <AdminTeamsPage />
          </> : activeNav === "Saved replies" ? <>
            <AdminSavedRepliesPage canUseInternal={!currentUser || userHasPermission(currentUser, "tickets.internal_note")} />
          </> : activeNav === "My saved replies" ? <>
            <AdminSavedRepliesPage personal canUseInternal={!currentUser || userHasPermission(currentUser, "tickets.internal_note")} />
          </> : <>
          <div className="page-heading-row">
            <div><h1>{pageHeading}</h1><p className="page-description">{pageDescription}</p></div>
            {canCreateTicket && <div className="page-actions"><button className="primary-button" onClick={openNewTicketForm}><Plus size={16} strokeWidth={2} /><span>New request</span></button></div>}
          </div>

          {isOverviewPage && <>
            <div className="overview-data-label"><span>{currentUser ? "Live organization data" : "Sample preview data"}</span></div>
            {currentUser && isDashboardLoading && <section className="dashboard-state" role="status">Loading overview…</section>}
            {currentUser && dashboardError && !isDashboardLoading && <section className="dashboard-state dashboard-state-error" role="alert"><div><strong>Overview unavailable</strong><p>{dashboardError}</p></div><button className="quiet-button" onClick={() => setDashboardRetry((value) => value + 1)}>Try again</button></section>}
            {overview && (!currentUser || (!isDashboardLoading && !dashboardError)) && <>
              <section className="metric-grid" aria-label="Ticket overview">
                {overviewMetrics.map((metric) => <MetricCard key={metric.label} {...metric} />)}
              </section>

              {workspace !== "Requester" && overview.sla && <section className="panel sla-dashboard" aria-labelledby="sla-dashboard-title">
                <div className="panel-heading sla-dashboard-heading">
                  <div><h2 id="sla-dashboard-title">Service targets</h2><p>Response and resolution work that needs attention in your scope.</p></div>
                  <span className="sla-dashboard-enabled">Targets on</span>
                </div>
                <div className="sla-dashboard-metrics">
                  <div><span>Response at risk</span><strong>{overview.sla.responseAtRisk}</strong></div>
                  <div className="sla-dashboard-breached"><span>Response overdue</span><strong>{overview.sla.responseBreached}</strong></div>
                  <div><span>Resolution at risk</span><strong>{overview.sla.resolutionAtRisk}</strong></div>
                  <div className="sla-dashboard-breached"><span>Resolution overdue</span><strong>{overview.sla.resolutionBreached}</strong></div>
                </div>
                {overview.sla.attentionTickets.length > 0 ? <div className="sla-attention-list" aria-label="Tickets approaching or past service targets">
                  {overview.sla.attentionTickets.map((ticket) => <div className="sla-attention-row" key={ticket.ticketId}>
                    <button type="button" className="sla-ticket-link" onClick={() => setSelectedTicketId(`HD-${ticket.ticketNumber}`)}>
                      <span className="sla-ticket-number">HD-{ticket.ticketNumber}</span><strong>{ticket.title}</strong><small>{ticket.teamName}</small>
                    </button>
                    <div className="sla-badges">
                      {ticket.response && <span className={`sla-badge sla-badge-${ticket.response}`}>Response {ticket.response === "breached" ? "overdue" : "at risk"}</span>}
                      {ticket.resolution && <span className={`sla-badge sla-badge-${ticket.resolution}`}>Resolution {ticket.resolution === "breached" ? "overdue" : "at risk"}</span>}
                    </div>
                  </div>)}
                </div> : <p className="sla-all-clear"><CheckCircle2 size={15} /> All active tickets are within their service targets.</p>}
              </section>}

              {workspace !== "Requester" && <section className="insights-grid" aria-label="Ticket insights">
                <article className="panel volume-panel">
                  <div className="panel-heading"><div><h2>Ticket volume</h2><p>Requests over the last 30 days</p></div><button className="range-select">Last 30 days <ChevronDown size={14} /></button></div>
                  <div className="chart-legend"><span><i className="legend-dot legend-dot-black" /> Tickets created</span><span><i className="legend-dot legend-dot-blue" /> Tickets resolved</span></div>
                  <div className="chart-wrap" aria-label="Ticket volume over the last 30 days">
                    <div className="chart-y-labels">{chartTicks.map((tick, index) => <span key={index}>{tick}</span>)}</div>
                    {hasVolume ? <>
                      <svg className="volume-chart" viewBox="0 0 580 180" role="img" aria-label="Line chart comparing tickets created and resolved" preserveAspectRatio="none">
                        <defs><linearGradient id="ticket-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--chart-area)" stopOpacity="0.5" /><stop offset="100%" stopColor="var(--chart-area)" stopOpacity="0" /></linearGradient></defs>
                        <path className="chart-gridline" d="M0 18H580 M0 53H580 M0 88H580 M0 123H580 M0 158H580" />
                        <path className="chart-area" d={createdAreaPath} />
                        <path className="chart-line chart-line-primary" d={createdPath} />
                        <path className="chart-line chart-line-secondary" d={resolvedPath} />
                      </svg>
                    </> : <div className="chart-empty-state">No ticket volume in this period.</div>}
                    <div className="chart-x-labels">{volumeLabels.map((day, index) => <span key={`${day.date}-${index}`}>{index === volumeLabels.length - 1 ? "Today" : shortDate(day.date)}</span>)}</div>
                  </div>
                </article>

                <article className="panel priority-panel">
                  <div className="panel-heading"><div><h2>By priority</h2><p>Open requests by level</p></div><button className="more-button" aria-label="Priority breakdown"><MoreHorizontal size={19} /></button></div>
                  <div className="priority-total"><strong>{overview.summary.open}</strong><span>open tickets</span></div>
                  {overview.priorities.length > 0 ? <div className="priority-list">
                    {overview.priorities.map((item) => <div className="priority-row" key={item.key}>
                      <span className="priority-key"><i className="priority-dot" style={{ backgroundColor: item.color }} />{item.name}</span>
                      <strong>{item.count}</strong>
                      <div className="priority-track"><i style={{ width: `${Math.max(0, item.count / priorityMaximum * 100)}%`, backgroundColor: item.color }} /></div>
                    </div>)}
                  </div> : <p className="chart-empty-state">No active priorities.</p>}
                  <button className="text-link" onClick={() => setActiveNav(workspace === "Admin" ? "All tickets" : "All team tickets")}>View all tickets <ChevronRight size={14} /></button>
                </article>
              </section>}
            </>}
          </>}

          <section className="panel queue-panel">
            <div className="panel-heading queue-heading"><div><h2>{workspace === "Requester" ? "Your requests" : activeNav === "Overview" ? "Team queue" : activeNav}</h2><p>{workspace === "Requester" ? "Recent activity on your IT requests" : "Tickets that may need your attention"}</p></div><div className="queue-actions"><span className="demo-label">{currentUser ? "Live queue" : "Preview data"}</span><button className="icon-button queue-more" aria-label="More ticket list options"><MoreHorizontal size={19} /></button></div></div>
            {ticketDataError && currentUser && <div className="ticket-data-error" role="alert">{ticketDataError}</div>}
            <div className="ticket-table-wrap">
              <table className={"ticket-table " + (workspace === "Requester" ? "ticket-table-requester" : "")}>
                <thead><tr>{workspace !== "Requester" && <th className="checkbox-cell"><input aria-label="Select all tickets" type="checkbox" /></th>}<th>Ticket</th>{workspace !== "Requester" && <><th>Requester</th><th>Team</th></>}<th>Priority</th><th>Status</th><th>Updated</th>{workspace !== "Requester" && <th aria-label="More actions" />}</tr></thead>
                <tbody>
                  {isTicketListLoading && <tr><td colSpan={workspace === "Requester" ? 4 : 8} className="empty-state">Loading tickets…</td></tr>}
                  {!isTicketListLoading && pageTickets.map((ticket) => (
                    <tr key={ticket.id}>
                      {workspace !== "Requester" && <td className="checkbox-cell"><input aria-label={"Select " + ticket.id} type="checkbox" /></td>}
                      <td><div className="ticket-cell"><span className="ticket-id">{ticket.id}</span><button type="button" className="ticket-open-button" onClick={() => setSelectedTicketId(ticket.id)}>{ticket.subject}</button></div></td>
                      {workspace !== "Requester" && <><td><div className="requester-cell"><span className="user-avatar table-avatar">{ticket.initials}</span><span>{ticket.requester}</span></div></td>
                      <td><span className="team-cell">{ticket.team}</span></td></>}
                      <td><PriorityBadge priority={ticket.priority} /></td><td><StatusLabel status={ticket.status} /></td>
                      <td><span className="updated-cell">{ticket.updated}</span></td>{workspace !== "Requester" && <td><button className="row-more" aria-label={"More actions for " + ticket.id}><MoreHorizontal size={17} /></button></td>}
                    </tr>
                  ))}
                  {!isTicketListLoading && visibleTickets.length === 0 && <tr><td colSpan={workspace === "Requester" ? 4 : 8} className="empty-state">{ticketDataError ? "The queue is unavailable." : currentUser ? "No tickets in this view yet." : "No tickets match this view."}</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="ticket-mobile-list" role="list" aria-label={workspace === "Requester" ? "Your requests" : "Tickets"}>
              {isTicketListLoading ? <p className="ticket-mobile-empty" role="status">Loading tickets…</p> : visibleTickets.length === 0 ? <p className="ticket-mobile-empty">{ticketDataError ? "The queue is unavailable." : currentUser ? "No tickets in this view yet." : "No tickets match this view."}</p> : pageTickets.map((ticket) => (
                <article className="ticket-mobile-card" role="listitem" key={ticket.id}>
                  <div className="ticket-mobile-meta"><span className="ticket-id">{ticket.id}</span><span className="updated-cell">{ticket.updated}</span></div>
                  <button type="button" className="ticket-mobile-subject" onClick={() => setSelectedTicketId(ticket.id)}>{ticket.subject}</button>
                  {workspace !== "Requester" && <div className="ticket-mobile-context"><span className="ticket-mobile-requester"><span className="user-avatar table-avatar">{ticket.initials}</span>{ticket.requester}</span><span>{ticket.team}</span></div>}
                  <div className="ticket-mobile-status"><PriorityBadge priority={ticket.priority} /><StatusLabel status={ticket.status} /></div>
                </article>
              ))}
            </div>
            <div className="table-footer">
              <span>Showing {displayedTicketStart}{displayedTicketEnd > displayedTicketStart ? `–${displayedTicketEnd}` : ""} of {visibleTickets.length} tickets</span>
              {ticketPageCount > 1 && <div className="pagination" aria-label="Ticket list pagination">
                <button type="button" aria-label="Previous page" onClick={() => setTicketPage(currentTicketPage - 1)} disabled={currentTicketPage === 1}>‹</button>
                {visiblePageNumbers.map((page) => <button
                  type="button"
                  key={page}
                  aria-label={`Go to page ${page}`}
                  aria-current={currentTicketPage === page ? "page" : undefined}
                  className={currentTicketPage === page ? "page-active" : ""}
                  onClick={() => setTicketPage(page)}
                >{page}</button>)}
                <button type="button" aria-label="Next page" onClick={() => setTicketPage(currentTicketPage + 1)} disabled={currentTicketPage === ticketPageCount}>›</button>
              </div>}
            </div>
          </section>
          </>}
          <footer className="page-footer"><span>© {branding.name}</span><a href="#support">Support</a><a href="#about">About</a><span>Self-hosted IT support</span></footer>
        </main>
      </section>

      <aside className="activity-rail" aria-label={selectedTicket ? "Ticket information" : workspace === "Requester" ? "Your updates" : activeNav === "Settings" ? "Organization settings help" : activeNav === "Forms & categories" ? "Forms and categories help" : activeNav === "People & roles" ? "People and roles help" : activeNav === "Roles & permissions" ? "Roles and permissions help" : activeNav === "Saved replies" || activeNav === "My saved replies" ? "Saved reply library help" : "Activity and team updates"}>
        {selectedTicket ? <>
          <section className="rail-section ticket-info-section">
            <div className="rail-heading"><h2>Ticket details</h2></div>
            <dl className="ticket-info-list">
              <div><dt>Status</dt><dd><StatusLabel status={selectedTicket.status} /></dd></div>
              <div><dt>Priority</dt><dd><PriorityBadge priority={selectedTicket.priority} /></dd></div>
              <div><dt>Category</dt><dd>{selectedTicket.category}</dd></div>
              <div><dt>Team</dt><dd>{selectedTicket.team}</dd></div>
              <div><dt>Assignee</dt><dd>{selectedTicket.assignee ?? "Unassigned"}</dd></div>
              <div><dt>Requester</dt><dd>{selectedTicket.requester}</dd></div>
            </dl>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Next step</h2></div>
            <p>{workspace === "Requester" ? "Reply here if you have more information for the IT team." : "Use a public reply to update the requester, or add a private note for your team."}</p>
          </section>
        </> : activeNav === "Settings" ? <>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Settings scope</h2></div>
            <p>Email, closure, and retention policies apply across the organization. Only admins can change them.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Mail delivery</h2></div>
            <p>SMTP relay details stay in the server environment. The email panel shows whether delivery is configured.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Existing tickets</h2></div>
            <p>Review any records a retention change would remove before applying it. Ticket details and attachments have separate timers.</p>
          </section>
        </> : activeNav === "Forms & categories" ? <>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Request forms</h2></div>
            <p>Each category can collect the details that help your IT team handle that type of request.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Routing</h2></div>
            <p>New tickets go to the selected team’s shared queue. Agents can transfer tickets later from the ticket details.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Existing tickets</h2></div>
            <p>Deactivating a category keeps it on existing tickets and removes it from new requests.</p>
          </section>
        </> : activeNav === "People & roles" ? <>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Workspace roles</h2></div>
            <p>Requester, Agent, and Admin can be combined on one account. The active workspace controls the actions shown in HelpDesk.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>First sign-in</h2></div>
            <p>Share the generated temporary password with the person. They must replace it before they can open tickets or settings.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Account access</h2></div>
            <p>Pausing an account prevents sign-in. Keep at least one active organization admin.</p>
          </section>
        </> : activeNav === "Saved replies" ? <>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Shared responses</h2></div>
            <p>Administrators manage the organization’s reply library. Agents can insert a response and edit it before sending.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Ticket visibility</h2></div>
            <p>Saved replies only appear in staff ticket conversations and do not send until an agent submits the reply.</p>
          </section>
        </> : activeNav === "My saved replies" ? <>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Personal responses</h2></div>
            <p>Only you can manage and see these saved replies. Organization replies remain available alongside them in the ticket composer.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Public and internal</h2></div>
            <p>Mark internal templates carefully. HelpDesk asks before an internal template is sent as a public reply.</p>
          </section>
        </> : activeNav === "Roles & permissions" ? <>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Role scope</h2></div>
            <p>Ticket visibility scopes determine which workspace a role can enter. Other permissions control actions within that scope.</p>
          </section>
          <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Standard roles</h2></div>
            <p>Requester, Agent, and Admin stay protected. Create custom roles for narrower access and assign them from People &amp; roles.</p>
          </section>
        </> : <>
          <section className="rail-section activity-section">
            <div className="rail-heading"><h2>{workspace === "Requester" ? "Recent updates" : "Recent activity"}</h2><span className="notification-count">{currentUser ? "Live" : "Preview"}</span></div>
            {currentUser && isDashboardLoading ? <p className="rail-empty-state">Loading activity…</p> : currentUser && dashboardError ? <p className="rail-empty-state">Activity is unavailable.</p> : railActivity.length === 0 ? <p className="rail-empty-state">No recent activity.</p> : <div className="activity-list">{railActivity.map((item, index) => {
              const initials = item.actorName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
              const avatarClass = ["lavender", "mint", "sky"][index % 3];
              return <div className="activity-item" key={item.id}>
                <span className={"user-avatar activity-avatar avatar-" + avatarClass}>{initials}</span>
                <div><strong>{item.actorName} {activityVerbs[item.eventKey] ?? "updated the ticket"}</strong><span>HD-{item.ticketNumber} · {item.title}</span><span>{relativeTime(item.createdAt)}</span></div>
              </div>;
            })}</div>}
          </section>
          {workspace !== "Requester" && <section className="rail-section team-section">
            <div className="rail-heading"><h2>Team workload</h2><span className="notification-count">{currentUser ? "Your teams" : "Preview"}</span></div>
            {currentUser && isDashboardLoading ? <p className="rail-empty-state">Loading teams…</p> : currentUser && dashboardError ? <p className="rail-empty-state">Team workload is unavailable.</p> : railTeams.length === 0 ? <p className="rail-empty-state">No teams are available in this view.</p> : railTeams.map((team, index) => {
              const initials = team.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
              const avatarClass = ["lavender", "mint", "sky"][index % 3];
              return <div className="team-member team-workload-item" key={team.id}>
                <span className={"user-avatar activity-avatar avatar-" + avatarClass}>{initials}</span>
                <div><strong>{team.name}</strong><span>{team.activeAgents} active agent{team.activeAgents === 1 ? "" : "s"}</span></div>
                <span className="team-load-count"><strong>{team.openTickets}</strong><small>{team.unassignedTickets} unassigned</small></span>
              </div>;
            })}
          </section>}
          {workspace === "Requester" && <section className="rail-section requester-help-section">
            <div className="rail-heading"><h2>Helpful tips</h2></div>
            <p>Reply to a request or add an attachment from its details. The IT team will be notified by email.</p>
            <button className="rail-link">How requests work <ChevronRight size={13} /></button>
          </section>}
        </>}
      </aside>

      {isNewTicketOpen && (
        <div className="modal-backdrop" role="presentation">
          <section className="request-modal" role="dialog" aria-modal="true" aria-labelledby="new-request-title">
            <div className="modal-header"><div><span className="modal-kicker">NEW TICKET</span><h2 id="new-request-title">Submit an IT request</h2><p>Tell us what you need help with.</p></div><button className="icon-button modal-close" disabled={isCreatingTicket} onClick={closeNewTicketForm} aria-label="Close request form"><X size={18} /></button></div>
            <form id="new-request-form" onSubmit={createTicket} className="request-form">
              <label className="form-field"><span>Request title <b>*</b></span><input autoFocus required maxLength={120} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Briefly describe what you need" /></label>
              <div className="form-row">
                <label className="form-field"><span>Category <b>*</b></span><select required value={activeTicketFormCategories.some((option) => option.key === category) ? category : selectedCategory.key} onChange={(event) => { setCategory(event.target.value); setCustomFieldValues({}); }}>{activeTicketFormCategories.length === 0 && <option value="">No active categories</option>}{activeTicketFormCategories.map((option) => <option key={option.key} value={option.key}>{option.name}</option>)}</select></label>
                <label className="form-field"><span>Priority <b>*</b></span><select value={priority} onChange={(event) => setPriority(event.target.value as Priority)}><option>Low</option><option>Normal</option><option>High</option><option>Urgent</option></select></label>
              </div>
              {selectedCategory.description && <p className="selected-category-description">{selectedCategory.description}</p>}
              <FormFieldInputs fields={selectedCategory.fields} values={customFieldValues} onChange={(key, value) => setCustomFieldValues((current) => ({ ...current, [key]: value }))} />
              {activeTicketFormCategories.length === 0 && <div className="ticket-form-error" role="alert">No active request categories are available. Ask an administrator to activate a category and assign it to an active team.</div>}
              <label className="form-field"><span>Details <b>*</b></span><textarea required rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add details that will help the IT team." /></label>
              <label className="attachment-button"><Paperclip size={15} />{attachmentFiles.length ? attachmentFiles.length + " file" + (attachmentFiles.length === 1 ? "" : "s") + " selected" : "Add attachments"}<input type="file" multiple onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length > 5) {
                  setTicketFormError("Choose no more than 5 files at a time.");
                  event.target.value = "";
                  return;
                }
                setTicketFormError("");
                setAttachmentFiles(files);
              }} /></label>
              {attachmentFiles.length > 0 && <ul className="selected-attachments">{attachmentFiles.map((file, index) => <li key={file.name + "-" + file.lastModified + "-" + index}><span>{file.name}</span><small>{(file.size / 1024).toFixed(1)} KB</small><button type="button" aria-label={"Remove " + file.name} onClick={() => setAttachmentFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}>Remove</button></li>)}</ul>}
              {ticketFormError && <div className="ticket-form-error" role="alert">{ticketFormError}</div>}
            </form>
            <div className="form-footer"><span>Routing to <strong>{selectedCategory.teamName}</strong></span><div><button type="button" className="quiet-button" disabled={isCreatingTicket} onClick={closeNewTicketForm}>Cancel</button><button form="new-request-form" type="submit" className="primary-button" disabled={isCreatingTicket || activeTicketFormCategories.length === 0}><Send size={15} />{isCreatingTicket ? "Submitting…" : "Submit request"}</button></div></div>
          </section>
        </div>
      )}
    </div>
  );
}

export default App;
