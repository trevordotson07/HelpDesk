import { Tutorial } from "./Tutorial.js";
import type { ReleaseNotice } from "./NotificationCenter.js";
import { useNotifications, NotificationList } from "./NotificationCenter.js";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  Bell, CheckCircle2, ChevronDown, ChevronRight,
  Command,
  LogOut, Menu, Moon, PanelLeft, PanelLeftOpen, Paperclip, Plus, Search, Send,
  Sun, X,
} from "lucide-react";
import { AuthScreen, type AuthView, type SignedInUser } from "./AuthScreen.js";
import { TicketDetail, type TicketSummary } from "./TicketDetail.js";
import { UpdatesCard } from "./UpdatesCard.js";
import { AdminCreateModal } from "./AdminCreateModal.js";
const AdminSettingsPage=lazy(()=>import("./AdminSettingsPage.js").then(m=>({default:m.AdminSettingsPage})));
import { AdminFormsPage } from "./AdminFormsPage.js";
import { AdminPeoplePage } from "./AdminPeoplePage.js";
import { AdminRolesPage } from "./AdminRolesPage.js";
import { AdminTeamsPage } from "./AdminTeamsPage.js";
import { AdminSavedRepliesPage } from "./AdminSavedRepliesPage.js";
import { AdminSavedViewsPage } from "./AdminSavedViewsPage.js";
import { UserProfilePage } from "./UserProfilePage.js";
const ReportsPage=lazy(()=>import("./ReportsPage.js").then(m=>({default:m.ReportsPage})));
import { BulkTicketActions } from "./BulkTicketActions.js";
const EquipmentPage=lazy(()=>import("./EquipmentPage.js").then(m=>({default:m.EquipmentPage})));
import { AdminAutomationPage } from "./AdminAutomationPage.js";
import type { HelpArticle } from "./KnowledgePage.js";
const KnowledgePage=lazy(()=>import("./KnowledgePage.js").then(m=>({default:m.KnowledgePage})));
import { FormFieldInputs } from "./FormFieldInputs.js";
import { UuiIcon, type UuiIconName } from "./UuiIcon.js";
import { defaultTicketFormCategories, ticketFieldValuesToPayload, type TicketFormCategory } from "./ticket-forms.js";
import { defaultSavedViews, priorityKeyForTicket, type SavedView, type SavedViewsResponse } from "./saved-views.js";
import { brandAccentStyles } from "./brand-accent.js";

type Workspace = "Requester" | "Agent" | "Admin";
function KnowledgeSuggestions({ search, workspace }: { search: string; workspace: Workspace }) {
  const [articles, setArticles] = useState<HelpArticle[]>([]);
  useEffect(() => {
    if (search.trim().length < 3) { setArticles([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/knowledge?q=${encodeURIComponent(search.trim().slice(0, 200))}`, { credentials: "same-origin", signal: controller.signal })
        .then(async (response) => response.ok ? response.json() as Promise<{ articles: HelpArticle[] }> : { articles: [] })
        .then((result) => { if (!controller.signal.aborted) setArticles(result.articles.filter((article) => article.status === "published").slice(0, 3)); })
        .catch(() => undefined);
    }, 300);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [search]);
  if (!articles.length) return null;
  return <aside className="knowledge-suggestions" aria-label="Suggested help articles"><strong>These articles might help</strong>
    {articles.map((article) => <a key={article.id} href={`/?workspace=${workspace.toLowerCase()}&page=Help+center&article=${encodeURIComponent(article.id)}`} target="_blank" rel="noopener noreferrer">{article.title}</a>)}
  </aside>;
}
function readScreenRoute(): { workspace: Workspace; page: string } | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("workspace")?.toLowerCase();
  const workspace = raw === "requester" ? "Requester" : raw === "agent" ? "Agent" : raw === "admin" ? "Admin" : null;
  const page = params.get("page");
  return workspace && page ? { workspace, page } : null;
}
type SavedBrowserAccount = Pick<SignedInUser, "id" | "email" | "displayName">;
type AppSearchResult = { id: string; kind: "Ticket" | "Page" | "Action"; label: string; detail: string; workspace?: Workspace; ticket?: Ticket; action?: string; savedViewId?: string };
type Priority = "Urgent" | "High" | "Normal" | "Low";
type TicketStatus = "New" | "In progress" | "Waiting on requester" | "Resolved" | "Closed" | "Cancelled";
type ThemePreference = "organization" | "device" | "light" | "dark";
type OrganizationBranding = { name: string; logoUrl: string | null; brandColor: string | null; defaultTheme: "light" | "dark" };

const defaultBranding: OrganizationBranding = { name: "HelpDesk", logoUrl: null, brandColor: null, defaultTheme: "light" };
const savedAccountStorageKey = "helpdesk.saved-accounts";
const suppressedSavedAccountStorageKey = "helpdesk.suppressed-saved-accounts";

function resolveTheme(preference: ThemePreference, organizationTheme: "light" | "dark", deviceDarkMode: boolean): "light" | "dark" {
  if (preference === "organization") return organizationTheme;
  if (preference === "device") return deviceDarkMode ? "dark" : "light";
  return preference;
}

function readSavedAccounts(): SavedBrowserAccount[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(savedAccountStorageKey) ?? "[]");
    if (!Array.isArray(value)) return [];
    const suppressedAccountIds = readSuppressedSavedAccountIds();
    return value.filter((account): account is SavedBrowserAccount => Boolean(account) && typeof account === "object" &&
      typeof account.id === "string" && !suppressedAccountIds.has(account.id) && typeof account.email === "string" && typeof account.displayName === "string");
  } catch {
    return [];
  }
}

function readSuppressedSavedAccountIds(): Set<string> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(suppressedSavedAccountStorageKey) ?? "[]");
    return Array.isArray(value) ? new Set(value.filter((id): id is string => typeof id === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function isSavedAccountSuppressed(userId: string): boolean {
  return readSuppressedSavedAccountIds().has(userId);
}

function setSavedAccountSuppressed(userId: string, suppressed: boolean): void {
  const ids = readSuppressedSavedAccountIds();
  if (suppressed) ids.add(userId);
  else ids.delete(userId);
  try { window.localStorage.setItem(suppressedSavedAccountStorageKey, JSON.stringify([...ids].slice(-100))); } catch { /* Storage can be disabled by the browser. */ }
}

function rememberAccountLocally(user: SavedBrowserAccount): SavedBrowserAccount[] {
  if (isSavedAccountSuppressed(user.id)) return readSavedAccounts();
  const next = [user, ...readSavedAccounts().filter((account) => account.id !== user.id)].slice(0, 10);
  try { window.localStorage.setItem(savedAccountStorageKey, JSON.stringify(next)); } catch { /* Storage can be disabled by the browser. */ }
  return next;
}

function readSidebarCollapsed(): boolean {
  try { return window.localStorage.getItem("helpdesk.sidebar-collapsed") === "true"; } catch { return false; }
}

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
    overdueTicketIds?: string[];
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
    const y = 174 - (value / maxValue) * 168;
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
    { title: "MY WORK", links: [{ label: "My requests", icon: "ticket" }, { label: "Following", icon: "users" }, { label: "Equipment", icon: "layers" }] },
    { title: "MY TOOLS", links: [{ label: "Help center", icon: "help" }, { label: "My profile", icon: "users" }] },
  ],
  Agent: [
    { title: "FAVORITES", links: [{ label: "Overview", icon: "home" }, { label: "Assigned to me", icon: "userCheck" }, { label: "Unassigned team", icon: "inbox" }, { label: "Waiting on requester", icon: "clock" }] },
    { title: "WORKSPACE", links: [{ label: "All team tickets", icon: "layers" }, { label: "Equipment", icon: "layers" }, { label: "Reports", icon: "layers" }] },
    { title: "MY TOOLS", links: [{ label: "Help center", icon: "help" }, { label: "Saved views", icon: "layers" }, { label: "My saved replies", icon: "mail" }, { label: "My profile", icon: "users" }] },
  ],
  Admin: [
    { title: "OVERVIEW", links: [{ label: "Overview", icon: "home" }, { label: "All tickets", icon: "inbox" }, { label: "Equipment", icon: "layers" }, { label: "Reports", icon: "layers" }] },
    { title: "ADMINISTRATION", links: [{ label: "People & roles", icon: "users" }, { label: "Roles & permissions", icon: "userCheck" }, { label: "Teams & routing", icon: "building" }, { label: "Forms & categories", icon: "fileAttachment" }, { label: "Automation", icon: "settings" }, { label: "Saved views", icon: "layers" }, { label: "Saved replies", icon: "mail" }, { label: "Settings", icon: "settings" }] },
    { title: "MY TOOLS", links: [{ label: "Help center", icon: "help" }, { label: "My saved replies", icon: "mail" }, { label: "My profile", icon: "users" }] },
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
  const oauthResultFromUrl = useRef<string | null>(new URLSearchParams(window.location.search).get("oauth"));
  const invitationFromUrl = useRef<string | null>(new URLSearchParams(window.location.search).get("invitation"));
  const passwordResetFromUrl = useRef<string | null>(new URLSearchParams(window.location.search).get("passwordReset"));
  const [invitationToken, setInvitationToken] = useState<string | null>(null);
  const [passwordResetToken, setPasswordResetToken] = useState<string | null>(null);
  const [authCheck, setAuthCheck] = useState(0);
  const [currentUser, setCurrentUser] = useState<SignedInUser | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>("Agent");
  const [activeNav, setActiveNav] = useState("Overview");
  const [darkMode, setDarkMode] = useState(() => document.documentElement.dataset.theme === "dark");
  const [systemDarkMode, setSystemDarkMode] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  const [branding, setBranding] = useState<OrganizationBranding>(defaultBranding);
  const [savedViews, setSavedViews] = useState<SavedView[]>(defaultSavedViews);
  const [organizationSavedViews, setOrganizationSavedViews] = useState<SavedView[]>(defaultSavedViews);
  const [customSavedViews, setCustomSavedViews] = useState<SavedView[]>([]);
  const [disabledOrganizationViewIds, setDisabledOrganizationViewIds] = useState<string[]>([]);
  const [isSavedViewsPersonalized, setIsSavedViewsPersonalized] = useState(false);
  const [brandingLoaded, setBrandingLoaded] = useState(false);
  const [isThemeMenuOpen, setIsThemeMenuOpen] = useState(false);
  const [themeSaveError, setThemeSaveError] = useState("");
  const [previewThemePreference, setPreviewThemePreference] = useState<ThemePreference>("organization");
  const [tickets, setTickets] = useState(startingTickets);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketDataError, setTicketDataError] = useState("");
  const [ticketReload, setTicketReload] = useState(0);
  const ticketScopeKey = useRef("");
  const [isTicketListLoading, setIsTicketListLoading] = useState(false);
  const [dashboardData, setDashboardData] = useState<DashboardOverview | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [isDashboardLoading, setIsDashboardLoading] = useState(false);
  const [dashboardRetry, setDashboardRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [globalSearchTickets, setGlobalSearchTickets] = useState<{ ticket: Ticket; workspace: Workspace }[]>([]);
  const [isGlobalSearchLoading, setIsGlobalSearchLoading] = useState(false);
  const [globalSearchError, setGlobalSearchError] = useState("");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(readSidebarCollapsed);
  const [savedAccounts, setSavedAccounts] = useState<SavedBrowserAccount[]>(readSavedAccounts);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [accountSwitcherError, setAccountSwitcherError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [accountMethodNotice, setAccountMethodNotice] = useState("");
  const [initialMfaStage, setInitialMfaStage] = useState<"verify" | "enroll" | null>(null);
  const handleInitialMfaHandled = useCallback(() => setInitialMfaStage(null), []);
  const [isAccountActionBusy, setIsAccountActionBusy] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [volumeRange, setVolumeRange] = useState<7 | 30>(30);
  const [selectedTicketIds, setSelectedTicketIds] = useState<string[]>([]);
  const [bulkResult, setBulkResult] = useState("");
  const [ticketPage, setTicketPage] = useState(1);
  const [queueSize, setQueueSize] = useState(25);
  const [ticketTotal,setTicketTotal]=useState(0);
  const [tutorialReplay, setTutorialReplay] = useState(0);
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
  const notificationAccountRef = useRef(currentUser?.id);
  notificationAccountRef.current = currentUser?.id;
  const notificationTriggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const dashboardScopeKey = useRef("");
  const routeReady = useRef(false);
  const linkedTicketRef = useRef<{ ticket: Ticket; workspace: Workspace } | null>(null);
  const pendingTicketLinkRef = useRef(new URLSearchParams(window.location.search).get("ticket"));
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
      .catch(() => undefined)
      .finally(() => { if (active) setBrandingLoaded(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const updateDeviceTheme = () => setSystemDarkMode(mediaQuery.matches);
    updateDeviceTheme();
    mediaQuery.addEventListener("change", updateDeviceTheme);
    return () => mediaQuery.removeEventListener("change", updateDeviceTheme);
  }, []);

  useEffect(() => {
    if (!currentUser || (!userHasPermission(currentUser, "tickets.view_team") && !userHasPermission(currentUser, "tickets.view_all"))) {
      setSavedViews(defaultSavedViews);
      setOrganizationSavedViews(defaultSavedViews);
      setCustomSavedViews([]);
      setDisabledOrganizationViewIds([]);
      setIsSavedViewsPersonalized(false);
      return;
    }
    let active = true;
    fetch("/api/saved-views", { credentials: "same-origin" })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as SavedViewsResponse | null;
        if (!response.ok || !payload || !Array.isArray(payload.savedViews) || !Array.isArray(payload.organizationSavedViews) || !Array.isArray(payload.customSavedViews) || !Array.isArray(payload.disabledOrganizationViewIds)) throw new Error("Saved views could not be loaded.");
        if (active) {
          setSavedViews(payload.savedViews);
          setOrganizationSavedViews(payload.organizationSavedViews);
          setCustomSavedViews(payload.customSavedViews);
          setDisabledOrganizationViewIds(payload.disabledOrganizationViewIds);
          setIsSavedViewsPersonalized(payload.isPersonalized);
        }
      })
      .catch(() => {
        if (active) {
          setSavedViews(defaultSavedViews);
          setOrganizationSavedViews(defaultSavedViews);
          setCustomSavedViews([]);
          setDisabledOrganizationViewIds([]);
          setIsSavedViewsPersonalized(false);
        }
      });
    return () => { active = false; };
  }, [currentUser?.id]);

  useEffect(() => {
    if (!brandingLoaded || authView === "loading") return;
    const preference = currentUser?.themePreference ?? previewThemePreference;
    const theme = resolveTheme(preference, branding.defaultTheme, systemDarkMode);
    setDarkMode(theme === "dark");
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try { window.localStorage.setItem("helpdesk.theme", theme); } catch { /* Storage can be disabled by the browser. */ }
  }, [authView, branding.defaultTheme, brandingLoaded, currentUser?.themePreference, previewThemePreference, systemDarkMode]);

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

        const oauthResult = oauthResultFromUrl.current;
        if (oauthResult) {
          oauthResultFromUrl.current = null;
          const cleanedUrl = new URL(window.location.href);
          cleanedUrl.searchParams.delete("oauth");
          window.history.replaceState(window.history.state, "", `${cleanedUrl.pathname}${cleanedUrl.search}${cleanedUrl.hash}`);
          if (oauthResult === "mfa-verify" || oauthResult === "mfa-enroll") {
            setInitialMfaStage(oauthResult === "mfa-verify" ? "verify" : "enroll");
            setAuthView("sign-in");
            return;
          }
          if (oauthResult === "failed") {
            setAuthNotice("Sign-in or account linking could not be completed. If you already have an account, sign in with it and try connecting the provider again from My profile.");
            setAccountMethodNotice("The sign-in method could not be connected. Try again, or choose a different provider account.");
          }
          if (oauthResult === "linked") {
            setAccountMethodNotice("Sign-in method connected. You can now use it to sign in to this account.");
          }
        }

        const userResponse = await fetch("/api/auth/me", { credentials: "same-origin" });
        if (userResponse.ok) {
          const result = await userResponse.json() as { user: SignedInUser };
          if (!active) return;
          // Restoring an active session must not silently opt the account back into quick switching.
          if (oauthResult === "login") acceptUser(result.user, true, true);
          else {
            acceptUser(result.user, false);
            if (oauthResult === "linked" || oauthResult === "failed") setActiveNav("My profile");
          }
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
    const nextScopeKey = `${currentUser.id}:${workspace}`;
    if (ticketScopeKey.current !== nextScopeKey) {
      ticketScopeKey.current = nextScopeKey;
      setTickets([]);
    }

    const controller=new AbortController();
    const limit=activeNav==="Overview"?6:queueSize;
    const view=savedViews.find(v=>v.id===activeNav);
    const params=new URLSearchParams({workspace:workspace.toLowerCase(),limit:String(limit),offset:String((ticketPage-1)*limit)});
    if(view){
      params.set("priorities",view.priorityKeys.join(","));
      if(view.statusKeys?.length)params.set("statuses",view.statusKeys.join(","));
      if(view.teamIds?.length)params.set("teams",view.teamIds.join(","));
      if(view.assignee)params.set("assignee",view.assignee);
      if(view.overdueOnly)params.set("overdue","1");
    } else {
      const scope=({"Assigned to me":"me","Unassigned team":"unassigned","Waiting on requester":"waiting","My requests":"mine","Following":"following"} as Record<string,string>)[activeNav];
      if(scope==="me"||scope==="unassigned")params.set("assignee",scope);
      else if(scope)params.set("scope",scope);
    }
    fetch(`/api/tickets/page?${params}`, { credentials: "same-origin",signal:controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          if(active){setCurrentUser(null);setAuthView("sign-in");} return;
        }
        if (!response.ok) throw new Error("Tickets could not be loaded. Check your access and database connection.");
        const payload=await response.json() as {tickets:ApiTicket[];total:number};
        if(active){
          const loaded=payload.tickets.map(fromApiTicket);
          const linked=linkedTicketRef.current;
          setTicketTotal(payload.total);
          setTickets(linked?.workspace===workspace&&!loaded.some(t=>t.apiId===linked.ticket.apiId)?[linked.ticket,...loaded]:loaded);
        }
      })
      .catch((error:unknown)=>{if(active&&!controller.signal.aborted)setTicketDataError(error instanceof Error?error.message:"Tickets could not be loaded.");})
      .finally(()=>{if(active)setIsTicketListLoading(false);});

    return () => { active = false; controller.abort(); };
  }, [authView, currentUser, workspace, ticketReload,activeNav,ticketPage,queueSize,savedViews]);

  useEffect(() => {
    if (!currentUser || authView !== "workspace") return;
    const refresh = () => setDashboardRetry((value) => value + 1);
    window.addEventListener("focus", refresh);
    const interval = window.setInterval(refresh, 60_000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, [authView, currentUser?.id]);

  useEffect(() => {
    const ticketId = new URLSearchParams(window.location.search).get("ticket");
    if (!ticketId || !currentUser || authView !== "workspace") return;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ticketId)) return;
    let active = true;
    const route = readScreenRoute();
    const choices: Array<Workspace | undefined> = [route?.workspace, "Admin", "Agent", "Requester"];
    const scopes: Workspace[] = choices.filter((candidate, index, all): candidate is Workspace => candidate !== undefined && all.indexOf(candidate) === index && userCanUseWorkspace(currentUser, candidate));
    void (async () => {
      for (const scope of scopes) {
        const response = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}?workspace=${scope.toLowerCase()}`, { credentials: "same-origin" });
        if (response.status === 403 || response.status === 404) continue;
        if (!response.ok) throw new Error("The linked ticket could not be loaded. Try again.");
        const payload = await response.json() as { ticket: ApiTicket };
        return { ticket: fromApiTicket(payload.ticket), scope };
      }
      throw new Error("That ticket is unavailable to your account.");
    })().then(({ ticket, scope }) => {
        if (!active) return;
        linkedTicketRef.current = { ticket, workspace: scope };
        pendingTicketLinkRef.current = null;
        setWorkspace(scope);
        setTickets((current) => current.some((item) => item.apiId === ticket.apiId)
          ? current.map((item) => item.apiId === ticket.apiId ? ticket : item)
          : [ticket, ...current]);
        setActiveNav(scope === "Requester" ? "My requests" : scope === "Admin" ? "All tickets" : "All team tickets");
        setSelectedTicketId(ticket.id);
      })
      .catch((error: unknown) => {
        if (active) setTicketDataError(error instanceof Error ? error.message : "The linked ticket is unavailable.");
      });
    return () => { active = false; };
  }, [authView, currentUser?.id]);

  useEffect(() => {
    if (authView !== "workspace" || !routeReady.current) return;
    const url = new URL(window.location.href);
    url.searchParams.set("workspace",workspace.toLowerCase());
    url.searchParams.set("page",activeNav);
    if (activeNav !== "Help center") url.searchParams.delete("article");
    if(selectedTicketId) {
      const ticket=tickets.find((item)=>item.id===selectedTicketId);
      if(ticket?.apiId)url.searchParams.set("ticket",ticket.apiId);
    } else if (!pendingTicketLinkRef.current) url.searchParams.delete("ticket");
    window.history.replaceState({}, "", url);
  }, [authView, workspace, activeNav, selectedTicketId, tickets]);

  useEffect(() => {
    if (!currentUser || authView !== "workspace") {
      setDashboardData(null);
      setDashboardError("");
      setIsDashboardLoading(false);
      return;
    }

    let active = true;
    const nextScopeKey = `${currentUser.id}:${workspace}`;
    if (dashboardScopeKey.current !== nextScopeKey) {
      dashboardScopeKey.current = nextScopeKey;
      setDashboardData(null);
      setDashboardError("");
    }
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
        if (active) {
          setDashboardData(payload);
          setDashboardError("");
        }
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

  function acceptUser(user: SignedInUser, rememberInBrowser = false, explicitSignIn = false) {
    if (brandingLoaded) {
      const resolvedTheme = resolveTheme(user.themePreference ?? "organization", branding.defaultTheme, systemDarkMode);
      setDarkMode(resolvedTheme === "dark");
      document.documentElement.dataset.theme = resolvedTheme;
      document.documentElement.style.colorScheme = resolvedTheme;
      try { window.localStorage.setItem("helpdesk.theme", resolvedTheme); } catch { /* Storage can be disabled by the browser. */ }
    }
    invitationFromUrl.current = null;
    passwordResetFromUrl.current = null;
    setInvitationToken(null);
    setPasswordResetToken(null);
    setTickets([]);
    setTicketDataError("");
    setSelectedTicketId(null);
    setSelectedTicketIds([]);
    setDashboardData(null);
    setDashboardError("");
    setGlobalSearchTickets([]);
    setIsGlobalSearchLoading(false);
    setQuery("");
    setSearchOpen(false);
    setIsNotificationsOpen(false);
    setIsMobileNavOpen(false);
    if (explicitSignIn) setSavedAccountSuppressed(user.id, false);
    setCurrentUser(user);
    linkedTicketRef.current=null;
    setAuthNotice("");
    setPreviewThemePreference("organization");
    if (user.mustChangePassword) {
      setAuthView("change-password");
      return;
    }
    if (rememberInBrowser && !isSavedAccountSuppressed(user.id)) {
      setSavedAccounts(rememberAccountLocally(user));
      setAccountSwitcherError("");
      void fetch("/api/auth/remember-account", { method: "POST", credentials: "same-origin" })
        .then((response) => {
          if (!response.ok) setAccountSwitcherError("This account is available now, but could not be saved for quick switching.");
        })
        .catch(() => setAccountSwitcherError("This account is available now, but could not be saved for quick switching."));
    }
    const allowed: Workspace[] = [];
    if (userCanUseWorkspace(user, "Requester")) allowed.push("Requester");
    if (userCanUseWorkspace(user, "Agent")) allowed.push("Agent");
    if (userCanUseWorkspace(user, "Admin")) allowed.push("Admin");
    const route = readScreenRoute();
    const initialWorkspace = route && allowed.includes(route.workspace) ? route.workspace
      : allowed.includes("Admin") ? "Admin" : allowed.includes("Agent") ? "Agent" : "Requester";
    const restrictedPagePermissions:Record<string,string|string[]> = {"People & roles":"admin.people","Roles & permissions":"admin.roles","Teams & routing":"admin.teams","Forms & categories":"admin.forms",Automation:"admin.settings","Saved replies":"admin.saved_replies",Settings:["admin.settings","admin.branding"]};
    const routePermission=route ? restrictedPagePermissions[route.page] : undefined;
    const routeAllowed=!routePermission || (Array.isArray(routePermission) ? routePermission.some((permission)=>userHasPermission(user,permission)) : userHasPermission(user,routePermission));
    const routePage = routeAllowed && route?.workspace === initialWorkspace && navByWorkspace[initialWorkspace].some((group) => group.links.some((link) => link.label === route.page)) ? route.page : null;
    setWorkspace(initialWorkspace);
    setActiveNav(routePage ?? (initialWorkspace === "Requester" ? "My requests" : "Overview"));
    routeReady.current = true;
    setAuthView("workspace");
  }

  const visibleTickets = useMemo(() => {
    const availableTickets = currentUser ? tickets : tickets.filter((ticket) => {
      if (workspace === "Requester") {
        return ticket.requester === "Alex Morgan" || ticket.id === "HD-2839" || ticket.id === "HD-2835";
      }
      if (workspace === "Agent") return ticket.team === "IT Support" || ticket.assignee === "You";
      return true;
    });
    return availableTickets.filter((ticket) => {
      if(currentUser)return true;
      const matchesNav = (() => {
        const savedView = savedViews.find((view) => view.id === activeNav);
        if (savedView) {
          if (!savedView.priorityKeys.includes(priorityKeyForTicket(ticket.priorityKey, ticket.priority))) return false;
          if (savedView.statusKeys?.length && !savedView.statusKeys.includes(ticket.statusKey ?? ticket.status.toLowerCase())) return false;
          if (savedView.teamIds?.length && (!ticket.teamId || !savedView.teamIds.includes(ticket.teamId))) return false;
          if (savedView.assignee === "me" && ticket.assignee !== "You" && ticket.isCoAssignee !== true) return false;
          if (savedView.assignee === "unassigned" && ticket.assigneeId) return false;
          if (savedView.overdueOnly && !dashboardData?.sla?.overdueTicketIds?.includes(ticket.apiId ?? "")) return false;
          return true;
        }
        if (activeNav === "Assigned to me") return ticket.assignee === "You";
        if (activeNav === "Unassigned team") return ticket.assignee === null;
        if (activeNav === "Waiting on requester") return ticket.status === "Waiting on requester";
        if (activeNav === "My requests") return ticket.requester === "Alex Morgan";
        if (activeNav === "Following") return ticket.id === "HD-2839" || ticket.id === "HD-2835";
        return true;
      })();
      return matchesNav;
    });
  }, [activeNav, currentUser, dashboardData, savedViews, tickets, workspace]);

  const ticketsPerPage = activeNav === "Overview" ? 6 : queueSize;
  const ticketPageCount = Math.max(1, Math.ceil((currentUser?ticketTotal:visibleTickets.length) / ticketsPerPage));
  const currentTicketPage = Math.min(ticketPage, ticketPageCount);
  const ticketPageStart = (currentTicketPage - 1) * ticketsPerPage;
  const pageTickets = currentUser ? visibleTickets : visibleTickets.slice(ticketPageStart, ticketPageStart + ticketsPerPage);
  const selectedOnPageCount = pageTickets.filter((ticket) => selectedTicketIds.includes(ticket.id)).length;
  const isPageFullySelected = pageTickets.length > 0 && selectedOnPageCount === pageTickets.length;
  const displayedTicketStart = visibleTickets.length === 0 ? 0 : ticketPageStart + 1;
  const displayedTicketEnd = Math.min(ticketPageStart + ticketsPerPage, currentUser?ticketTotal:visibleTickets.length);
  const pageWindowStart = Math.max(1, Math.min(currentTicketPage - 1, ticketPageCount - 2));
  const visiblePageNumbers = Array.from(
    { length: Math.min(ticketPageCount, 3) },
    (_, index) => pageWindowStart + index,
  );

  useEffect(() => {
    setTicketPage(1);
  }, [activeNav, workspace]);

  useEffect(() => {
    if(!isTicketListLoading) setTicketPage((page) => Math.min(page, Math.max(1, Math.ceil((currentUser?ticketTotal:visibleTickets.length) / ticketsPerPage))));
  }, [ticketsPerPage, visibleTickets.length, currentUser,ticketTotal,isTicketListLoading]);

  const activeSavedView = savedViews.find((view) => view.id === activeNav);
  const pageHeading = activeSavedView?.name ?? (activeNav === "Overview" ? "Overview" : activeNav);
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
    "Saved views": "Choose which shared views appear in your sidebar and customize your own shortcuts.",
    "My profile": "Update your personal information and sign-in password.",
    "People & roles": "Manage who can access HelpDesk and the roles they hold.",
    "Roles & permissions": "Control what each role can view and do.",
    "Teams & routing": "Organize agents and route requests to the right teams.",
    "Forms & categories": "Customize the request forms and categories employees use.",
    "Saved replies": "Create reusable responses for your support team.",
    "My saved replies": "Manage your personal shortcuts for common responses.",
    Settings: "Set organization defaults for branding, notifications, and ticket workflows.",
  };
  const pageDescription = activeSavedView
    ? `Tickets matching your saved filters.`
    : pageDescriptionByNav[activeNav] ?? "Manage your IT support workspace.";
  const isOverviewPage = workspace === "Requester" ? activeNav === "My requests" : activeNav === "Overview";
  const overview = currentUser ? dashboardData : workspace === "Requester" ? requesterPreviewDashboard : previewDashboard;
  const unassignedCount = overview?.summary.unassigned ?? 0;
  const overviewMetrics = overview ? dashboardMetrics(overview, workspace) : [];
  const chartVolume = (overview?.volume ?? []).slice(-volumeRange);
  const volumeMaximum = Math.max(4, ...chartVolume.flatMap((day) => [day.created, day.resolved]));
  // Keep five labels and four readable intervals as ticket volume grows.
  const chartAxisStep = Math.max(1, Math.ceil(volumeMaximum / 4));
  const chartAxisMaximum = chartAxisStep * 4;
  const createdPath = chartPath(chartVolume.map((day) => day.created), chartAxisMaximum);
  const resolvedPath = chartPath(chartVolume.map((day) => day.resolved), chartAxisMaximum);
  const areaBaselineX = chartVolume.length === 1 ? 290 : 580;
  const areaStartX = chartVolume.length === 1 ? 290 : 0;
  const createdAreaPath = createdPath ? `${createdPath} L${areaBaselineX} 174 L${areaStartX} 174 Z` : "";
  const chartTicks = [4, 3, 2, 1, 0].map((step) => step * chartAxisStep);
  const volumeLabels = chartVolume.filter((_, index, days) => [0, Math.round((days.length - 1) / 4), Math.round((days.length - 1) / 2), Math.round((days.length - 1) * 3 / 4), days.length - 1].includes(index));
  const priorityMaximum = Math.max(1, ...((overview?.priorities ?? []).map((item) => item.count)));
  const hasVolume = chartVolume.some((day) => day.created > 0 || day.resolved > 0);

  const notifications = useNotifications(currentUser?.id, workspace);
  const [showUpdateDetails,setShowUpdateDetails]=useState(false);
  const [releaseNotice, setReleaseNotice] = useState<ReleaseNotice | null>(null);
  const canCheckUpdates = Boolean(currentUser && userHasPermission(currentUser, "admin.settings"));
  useEffect(() => {
    if (!canCheckUpdates || !currentUser) { setReleaseNotice(null); return; }
    const controller = new AbortController();
    const refresh = () => fetch("/api/admin/updates/notifications", {signal:controller.signal})
      .then(async response => response.ok ? await response.json() as ReleaseNotice[] : [])
      .then(rows => { if (!controller.signal.aborted) setReleaseNotice(rows[0] ?? null); })
      .catch(() => undefined);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [canCheckUpdates, currentUser?.id]);
  async function readReleaseNotice() {
    if (!releaseNotice) return;
    try {
      const response = await fetch("/api/admin/updates/read", {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({version:releaseNotice.version})});
      if(response.ok) setReleaseNotice(current => current ? {...current,read_at:new Date().toISOString()} : null);
    } catch { /* The next refresh will retry. */ }
  }
  const hasNewNotifications = notifications.items.some(item => !item.readAt) || Boolean(releaseNotice && !releaseNotice.read_at);
  useEffect(() => {
    if (!isNotificationsOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [isNotificationsOpen]);
  const selectedThemePreference = currentUser?.themePreference ?? previewThemePreference;
  const brandAccentStyle = brandAccentStyles(branding.brandColor);
  const adminPermissionByLink: Record<string, string | string[]> = {
    "People & roles": "admin.people",
    "Roles & permissions": "admin.roles",
    "Teams & routing": "admin.teams",
    "Forms & categories": "admin.forms",
    Automation: "admin.settings",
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
      if (link.label === "Saved views") return !currentUser || userHasPermission(currentUser, "tickets.view_team") || userHasPermission(currentUser, "tickets.view_all");
      return permissions.length === 0 || !currentUser || permissions.some((permission) => userHasPermission(currentUser, permission));
    }),
  })).filter((group) => group.links.length > 0);
  const activeTicketFormCategories = ticketFormCategories.filter((option) => option.isActive && option.teamIsActive);
  const selectedCategory = activeTicketFormCategories.find((option) => option.key === category)
    ?? activeTicketFormCategories[0]
    ?? defaultTicketFormCategories[0]!;
  const selectedTicket = selectedTicketId ? tickets.find((ticket) => ticket.id === selectedTicketId) ?? null : null;
  const hasRightRail = isNotificationsOpen;
  const profileName = currentUser?.displayName ?? "Alex Morgan";
  const profileInitials = profileName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const workspaceChoices: Workspace[] = currentUser
    ? (["Requester", "Agent", "Admin"] as const).filter((role) => userCanUseWorkspace(currentUser, role))
    : ["Requester", "Agent", "Admin"];
  const canCreateTicket = !currentUser || (workspace !== "Agent" && userHasPermission(currentUser, "tickets.create"));

  useEffect(() => {
    const term = query.trim();
    if (!currentUser || !searchOpen || term.length < 2) {
      setGlobalSearchTickets([]);
      setIsGlobalSearchLoading(false);
      setGlobalSearchError("");
      return;
    }
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsGlobalSearchLoading(true);
      setGlobalSearchError("");
      const scopes = (["Requester", "Agent", "Admin"] as const).filter((candidate) => userCanUseWorkspace(currentUser, candidate));
      void Promise.all(scopes.map(async (scope) => {
        const params = new URLSearchParams({ workspace: scope.toLowerCase(), q: term });
        const response = await fetch(`/api/tickets/search?${params.toString()}`, { credentials: "same-origin", signal: controller.signal });
        if (!response.ok) throw new Error("Ticket search is unavailable.");
        const payload = await response.json() as { tickets: ApiTicket[] };
        return payload.tickets.map((ticket) => ({ ticket: fromApiTicket(ticket), workspace: scope }));
      })).then((results) => {
        if (active) {
          const unique = new Map<string, { ticket: Ticket; workspace: Workspace }>();
          for (const result of results.flat()) unique.set(result.ticket.apiId ?? result.ticket.id, result);
          setGlobalSearchTickets([...unique.values()]);
        }
      }).catch(() => {
        if (active && !controller.signal.aborted) {
          setGlobalSearchTickets([]);
          setGlobalSearchError("Ticket search is unavailable. Try again in a moment.");
        }
      }).finally(() => {
        if (active) setIsGlobalSearchLoading(false);
      });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [currentUser, query, searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    function closeSearchOnOutsideClick(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Element && !target.closest(".search-box")) {
        setSearchOpen(false);
        searchRef.current?.blur();
      }
    }
    document.addEventListener("pointerdown", closeSearchOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeSearchOnOutsideClick);
  }, [searchOpen]);

  const searchablePages: AppSearchResult[] = workspaceChoices.flatMap((scope) => navByWorkspace[scope].flatMap((group) => group.links
    .filter((link) => {
      const required = adminPermissionByLink[link.label];
      const permissions = Array.isArray(required) ? required : required ? [required] : [];
      return !currentUser || permissions.length === 0 || permissions.some((permission) => userHasPermission(currentUser, permission));
    })
    .map((link) => ({ id: `page-${scope}-${link.label}`, kind: "Page" as const, label: link.label, detail: `${scope} workspace`, workspace: scope }))));
  if (workspaceChoices.some((scope) => scope !== "Requester")) {
    searchablePages.push(...savedViews.map((view) => ({ id: `saved-view-${view.id}`, kind: "Page" as const, label: view.name, detail: "Saved view", workspace: workspaceChoices.includes("Admin") ? "Admin" as const : "Agent" as const, savedViewId: view.id })));
  }
  const uniqueSearchPages = [...new Map(searchablePages.map((item) => [`${item.workspace}-${item.label}`, item])).values()];
  const normalizedSearch = query.trim().toLowerCase();
  const matchingPages = normalizedSearch ? uniqueSearchPages.filter((item) => `${item.label} ${item.detail}`.toLowerCase().includes(normalizedSearch)).slice(0, 5) : [];
  const matchingActions: AppSearchResult[] = normalizedSearch ? [
    ...(canCreateTicket ? [{ id: "action-new-request", kind: "Action" as const, label: "New request", detail: "Create a ticket", action: "new-request" }] : []),
    { id: "action-appearance", kind: "Action" as const, label: "Appearance settings", detail: "Choose organization, device, light, or dark theme", action: "appearance" },
    ...workspaceChoices.filter((scope) => scope !== workspace).map((scope) => ({ id: `action-workspace-${scope}`, kind: "Action" as const, label: `Switch to ${scope} workspace`, detail: "Change workspace", workspace: scope, action: "workspace" })),
  ].filter((item) => `${item.label} ${item.detail}`.toLowerCase().includes(normalizedSearch)).slice(0, 4) : [];
  const matchingTickets: AppSearchResult[] = normalizedSearch.length >= 2 ? globalSearchTickets
    .slice(0, 6)
    .map(({ ticket, workspace: scope }) => ({ id: `ticket-${scope}-${ticket.id}`, kind: "Ticket", label: `${ticket.id} · ${ticket.subject}`, detail: `${ticket.requester} · ${scope} workspace`, workspace: scope, ticket })) : [];
  const appSearchResults = [...matchingActions, ...matchingPages, ...matchingTickets];

  async function chooseThemePreference(preference: ThemePreference) {
    setThemeSaveError("");
    setIsThemeMenuOpen(false);
    const previousPreference = currentUser?.themePreference ?? previewThemePreference;
    const previousTheme = resolveTheme(previousPreference, branding.defaultTheme, systemDarkMode);
    const nextTheme = resolveTheme(preference, branding.defaultTheme, systemDarkMode);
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

  function applySavedViews(payload: SavedViewsResponse) {
    const removedActiveSavedView = savedViews.some((view) => view.id === activeNav) && !payload.savedViews.some((view) => view.id === activeNav);
    setSavedViews(payload.savedViews);
    setOrganizationSavedViews(payload.organizationSavedViews);
    setCustomSavedViews(payload.customSavedViews);
    setDisabledOrganizationViewIds(payload.disabledOrganizationViewIds);
    setIsSavedViewsPersonalized(payload.isPersonalized);
    if (removedActiveSavedView) setActiveNav("Overview");
  }

  function updateCurrentUser(user: SignedInUser | null, signInNotice?: string) {
    if (user) {
      setCurrentUser(user);
      if (!isSavedAccountSuppressed(user.id)) {
        setSavedAccounts(rememberAccountLocally(user));
        setAccountSwitcherError("");
        void fetch("/api/auth/remember-account", { method: "POST", credentials: "same-origin" })
          .then((response) => {
            if (!response.ok) setAccountSwitcherError("Your password changed, but this account could not be saved for quick switching.");
          })
          .catch(() => setAccountSwitcherError("Your password changed, but this account could not be saved for quick switching."));
      }
      return;
    }
    setCurrentUser(null);
    linkedTicketRef.current=null;
    pendingTicketLinkRef.current=null;
    setSelectedTicketId(null);
    setAuthNotice(signInNotice ?? "");
    setAuthView("sign-in");
  }

  function updateProfileUser(user: SignedInUser) {
    setCurrentUser(user);
    if (!isSavedAccountSuppressed(user.id)) setSavedAccounts(rememberAccountLocally(user));
  }

  function changeWorkspace(nextWorkspace: Workspace) {
    if (currentUser && !userCanUseWorkspace(currentUser, nextWorkspace)) return;
    setWorkspace(nextWorkspace);
    setSelectedTicketId(null);
    setSelectedTicketIds([]);
    setBulkResult("");
    setIsNotificationsOpen(false);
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
    if (event.key === "Escape") {
      setSearchOpen(false);
      searchRef.current?.blur();
    }
    if (event.key === "Enter" && appSearchResults[0]) {
      event.preventDefault();
      selectAppSearchResult(appSearchResults[0]);
    }
  }

  function selectAppSearchResult(result: AppSearchResult) {
    setQuery("");
    setSearchOpen(false);
    searchRef.current?.blur();
    if (result.kind === "Ticket" && result.ticket && result.workspace) {
      setWorkspace(result.workspace);
      setActiveNav(result.workspace === "Requester" ? "My requests" : result.workspace === "Admin" ? "All tickets" : "All team tickets");
      setTickets((current) => [result.ticket!, ...current.filter((ticket) => ticket.id !== result.ticket!.id)]);
      setIsNotificationsOpen(false);
      setSelectedTicketId(result.ticket.id);
      return;
    }
    if (result.kind === "Page" && result.workspace) {
      setWorkspace(result.workspace);
      setSelectedTicketId(null);
      setSelectedTicketIds([]);
      setIsNotificationsOpen(false);
      setActiveNav(result.savedViewId ?? result.label);
      return;
    }
    if (result.action === "new-request") {
      openNewTicketForm();
    } else if (result.action === "appearance") {
      setIsThemeMenuOpen(true);
    } else if (result.action === "workspace" && result.workspace) {
      changeWorkspace(result.workspace);
    }
  }

  async function signOut() {
    await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    setCurrentUser(null);
    setIsAccountMenuOpen(false);
    setAuthView("sign-in");
  }

  async function addAnotherAccount() {
    if (!currentUser) return;
    setIsAccountActionBusy(true);
    setAccountSwitcherError("");
    try {
      const response = await fetch("/api/auth/remember-account", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Could not save this account for quick switching.");
      setSavedAccountSuppressed(currentUser.id, false);
      setSavedAccounts(rememberAccountLocally(currentUser));
      await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" });
      setCurrentUser(null);
      setSelectedTicketId(null);
      setIsAccountMenuOpen(false);
      setAuthView("sign-in");
    } catch (error) {
      setAccountSwitcherError(error instanceof Error ? error.message : "Could not add another account.");
    } finally {
      setIsAccountActionBusy(false);
    }
  }

  async function switchSavedAccount(account: SavedBrowserAccount) {
    if (!currentUser || account.id === currentUser.id) return;
    setIsAccountActionBusy(true);
    setAccountSwitcherError("");
    try {
      const response = await fetch("/api/auth/switch-account", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: account.id, rememberCurrentAccount: !isSavedAccountSuppressed(currentUser.id) }),
      });
      const payload = await response.json().catch(() => null) as { user?: SignedInUser; message?: string | string[] } | null;
      if (!response.ok || !payload?.user) {
        const message = Array.isArray(payload?.message) ? payload.message.join(" ") : payload?.message;
        throw new Error(message || "Could not switch to that saved account. Sign in again to add it back.");
      }
      setSavedAccounts(rememberAccountLocally(payload.user));
      acceptUser(payload.user, false);
      setIsAccountMenuOpen(false);
    } catch (error) {
      setAccountSwitcherError(error instanceof Error ? error.message : "Could not switch accounts.");
    } finally {
      setIsAccountActionBusy(false);
    }
  }

  async function forgetSavedAccount(account: SavedBrowserAccount) {
    if (!currentUser) return;
    setIsAccountActionBusy(true);
    setAccountSwitcherError("");
    try {
      const response = await fetch("/api/auth/forget-account", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: account.id }),
      });
      if (!response.ok) throw new Error("Could not remove that saved account.");
      setSavedAccountSuppressed(account.id, true);
      const next = readSavedAccounts().filter((item) => item.id !== account.id);
      try { window.localStorage.setItem(savedAccountStorageKey, JSON.stringify(next)); } catch { /* Storage can be disabled by the browser. */ }
      setSavedAccounts(next);
    } catch (error) {
      setAccountSwitcherError(error instanceof Error ? error.message : "Could not remove that saved account.");
    } finally {
      setIsAccountActionBusy(false);
    }
  }

  function toggleNotifications() {
    if (isNotificationsOpen) {
      setIsNotificationsOpen(false);
      window.requestAnimationFrame(() => notificationTriggerRef.current?.focus());
      return;
    }
    setIsNotificationsOpen(true);
  }

  if (authView !== "workspace") {
    return <AuthScreen view={authView} invitationToken={invitationToken} passwordResetToken={passwordResetToken} darkMode={darkMode} organizationName={branding.name} logoUrl={branding.logoUrl} brandColor={branding.brandColor} notice={authNotice} initialMfaStage={initialMfaStage} onInitialMfaHandled={handleInitialMfaHandled} onToggleTheme={() => setDarkMode((value) => {
      const next = !value;
      const theme = next ? "dark" : "light";
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.colorScheme = theme;
      try { window.localStorage.setItem("helpdesk.theme", theme); } catch { /* Storage can be disabled by the browser. */ }
      return next;
    })} onAuthenticated={(user) => acceptUser(user, true, true)} onRetry={() => { setAuthView("loading"); setAuthCheck((value) => value + 1); }} onRequestPasswordReset={() => setAuthView("request-password-reset")} onGoToSignIn={() => { setPasswordResetToken(null); passwordResetFromUrl.current = null; setAuthView("sign-in"); }} setupAvailable={setupAvailable} />;
  }

  return (
    <div className={"app-shell " + (darkMode ? "theme-dark" : "theme-light") + (isSidebarCollapsed ? " sidebar-collapsed" : "") + (hasRightRail ? " app-shell-rail-open" : "")} style={brandAccentStyle}>
      {isMobileNavOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setIsMobileNavOpen(false)} />}

      <aside className={"sidebar " + (isMobileNavOpen ? "sidebar-open" : "")} aria-label="Main navigation">
        <div className="brand-row">
          {branding.logoUrl ? <img className="organization-logo" src={branding.logoUrl} alt="" referrerPolicy="no-referrer" /> : <div className="brand-mark" aria-hidden="true" style={branding.brandColor ? { outlineColor: branding.brandColor } : undefined}><span /></div>}
          <span className="brand-name">{branding.name}</span>
          <button className="icon-button sidebar-collapse" aria-label={isSidebarCollapsed ? "Expand navigation" : "Collapse navigation"} title={isSidebarCollapsed ? "Expand navigation" : "Collapse navigation"} onClick={() => setIsSidebarCollapsed((collapsed) => {
            const next = !collapsed;
            try { window.localStorage.setItem("helpdesk.sidebar-collapsed", String(next)); } catch { /* Storage can be disabled by the browser. */ }
            return next;
          })}>{isSidebarCollapsed ? <PanelLeftOpen size={17} strokeWidth={1.7} /> : <PanelLeft size={17} strokeWidth={1.7} />}</button>
          <button className="icon-button mobile-close" aria-label="Close navigation" onClick={() => setIsMobileNavOpen(false)}><X size={18} /></button>
        </div>

        <button className="profile-switcher" type="button" aria-expanded={isAccountMenuOpen} aria-controls="profile-account-menu" onClick={() => { setAccountSwitcherError(""); setIsAccountMenuOpen((open) => !open); }}>
          <span className="user-avatar user-avatar-sky">{currentUser?.avatarDataUrl ? <img src={currentUser.avatarDataUrl} alt="" /> : profileInitials}</span>
          <span className="profile-copy"><strong>{profileName}</strong><span>{workspace === "Admin" ? "Organization admin" : workspace === "Agent" ? "IT Support" : "Requester"}</span></span>
          <ChevronDown size={15} className="profile-chevron" />
        </button>
        {isAccountMenuOpen && <div id="profile-account-menu" className="profile-account-menu">
          <div className="profile-account-menu-heading">Signed-in accounts</div>
          {savedAccounts.length === 0 && <p className="profile-account-empty">Your account will appear here for quick switching.</p>}
          {savedAccounts.map((account) => <div className="profile-account-row" key={account.id}>
            <button type="button" className="profile-account-choice" disabled={isAccountActionBusy || account.id === currentUser?.id} onClick={() => void switchSavedAccount(account)}>
              <span className="profile-account-initials">{account.displayName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</span>
              <span className="profile-account-copy"><strong>{account.displayName}</strong><small>{account.email}</small></span>
              <span className="profile-account-state">{account.id === currentUser?.id ? "Active" : "Switch"}</span>
            </button>
            <button type="button" className="profile-account-remove" disabled={isAccountActionBusy} aria-label={`Remove ${account.email} from quick switching`} title="Remove from quick switching" onClick={() => void forgetSavedAccount(account)}><X size={13} /></button>
          </div>)}
          {currentUser && <button className="profile-account-add" type="button" disabled={isAccountActionBusy} onClick={() => void addAnotherAccount()}><Plus size={14} />Add another account</button>}
          {accountSwitcherError && <p className="profile-account-error" role="alert">{accountSwitcherError}</p>}
        </div>}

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
                  <button className={"nav-link " + (activeNav === label ? "nav-link-active" : "")} key={label} data-tutorial-page={label} onClick={() => {
                    setActiveNav(label);
                    setSelectedTicketId(null);
                    setSelectedTicketIds([]);
                    setIsNotificationsOpen(false);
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
              {savedViews.map((view) => <button className={"nav-link saved-view-link " + (activeNav === view.id ? "nav-link-active" : "")} key={view.id} title={view.name} aria-label={view.name} onClick={() => { setActiveNav(view.id); setSelectedTicketId(null); setSelectedTicketIds([]); setIsNotificationsOpen(false); setIsMobileNavOpen(false); }}><span className="nav-dot" style={{ backgroundColor: view.color }} /><span className="nav-link-label">{view.name}</span></button>)}
            </div>
          )}
        </div>
      </aside>

      <section className="workspace-column">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setIsMobileNavOpen(true)}><Menu size={19} /></button>
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={13} /><strong>{workspace === "Requester" ? "My Requests" : workspace === "Admin" ? "Admin Workspace" : "Agent Workspace"}</strong></div>
          <div className="topbar-actions">
            <div className="search-box">
              <Search size={16} strokeWidth={1.8} />
              <input ref={searchRef} type="search" value={query} onFocus={() => setSearchOpen(true)} onChange={(event) => setQuery(event.target.value)} onKeyDown={handleSearchKey} placeholder="Search HelpDesk" aria-label="Search tickets, pages, and actions" aria-keyshortcuts={isApplePlatform ? "Meta+K" : "Control+K"} aria-expanded={searchOpen && Boolean(query.trim())} aria-controls="global-search-results" />
              <kbd aria-label={`Shortcut ${searchShortcutModifier} K`}>{isApplePlatform ? <Command size={11} /> : <span>{searchShortcutModifier}</span>} K</kbd>
              {searchOpen && query.trim() && <div id="global-search-results" className="global-search-results" aria-label="Search results" onMouseDown={(event) => event.preventDefault()}>
                {matchingActions.length > 0 && <div className="global-search-group"><span>Actions</span>{matchingActions.map((result) => <button key={result.id} type="button" onClick={() => selectAppSearchResult(result)}><strong>{result.label}</strong><small>{result.detail}</small></button>)}</div>}
                {matchingPages.length > 0 && <div className="global-search-group"><span>Pages</span>{matchingPages.map((result) => <button key={result.id} type="button" onClick={() => selectAppSearchResult(result)}><strong>{result.label}</strong><small>{result.detail}</small></button>)}</div>}
                {matchingTickets.length > 0 && <div className="global-search-group"><span>Tickets</span>{matchingTickets.map((result) => <button key={result.id} type="button" onClick={() => selectAppSearchResult(result)}><strong>{result.label}</strong><small>{result.detail}</small></button>)}</div>}
                {isGlobalSearchLoading && <p className="global-search-state">Searching tickets…</p>}
                {globalSearchError && <p className="global-search-state" role="alert">{globalSearchError}</p>}
                {!isGlobalSearchLoading && !globalSearchError && appSearchResults.length === 0 && <p className="global-search-state">No matching pages, actions, or tickets.</p>}
              </div>}
            </div>
            <div className="theme-control">
              <button className="icon-button theme-toggle" aria-label="Appearance settings" aria-expanded={isThemeMenuOpen} onClick={() => { setIsThemeMenuOpen((value) => !value); setThemeSaveError(""); }}>{darkMode ? <Sun size={17} strokeWidth={1.7} /> : <Moon size={17} strokeWidth={1.7} />}</button>
              {isThemeMenuOpen && <div className="theme-menu" role="group" aria-label="Theme preference">
                <strong>Appearance</strong>
                <button type="button" className="theme-option" aria-pressed={selectedThemePreference === "organization"} onClick={() => void chooseThemePreference("organization")}><span>Organization default</span><small>{branding.defaultTheme === "dark" ? "Dark" : "Light"}</small></button>
                <button type="button" className="theme-option" aria-pressed={selectedThemePreference === "device"} onClick={() => void chooseThemePreference("device")}><span>Device default</span><small>{systemDarkMode ? "Dark" : "Light"}{selectedThemePreference === "device" ? <CheckCircle2 size={14} /> : null}</small></button>
                <button type="button" className="theme-option" aria-pressed={selectedThemePreference === "light"} onClick={() => void chooseThemePreference("light")}><span>Light</span>{selectedThemePreference === "light" && <CheckCircle2 size={14} />}</button>
                <button type="button" className="theme-option" aria-pressed={selectedThemePreference === "dark"} onClick={() => void chooseThemePreference("dark")}><span>Dark</span>{selectedThemePreference === "dark" && <CheckCircle2 size={14} />}</button>
                {themeSaveError && <p className="theme-menu-error" role="alert">{themeSaveError}</p>}
              </div>}
            </div>
            <button ref={notificationTriggerRef} type="button" className="icon-button topbar-notifications" aria-label="Notifications" aria-haspopup="dialog" aria-expanded={isNotificationsOpen} aria-controls="notifications-rail" onClick={toggleNotifications}><Bell size={17} strokeWidth={1.7} />{hasNewNotifications && <span className="notification-dot" />}</button>
            {currentUser && <button className="signout-button" onClick={() => void signOut()} aria-label={`Sign out ${profileName}`} title="Sign out"><LogOut size={14} /><span>Sign out</span></button>}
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
          ) : activeNav === "Help center" && currentUser ? <Suspense fallback={<p role="status">Loading…</p>}><KnowledgePage staff={workspace!=="Requester"} onReplay={()=>setTutorialReplay(n=>n+1)} userId={currentUser.id} canDraft={userHasPermission(currentUser, "knowledge.draft") || userHasPermission(currentUser, "knowledge.publish")} canPublish={userHasPermission(currentUser, "knowledge.publish")} /></Suspense> : activeNav === "Equipment" && currentUser ? <Suspense fallback={<p role="status">Loading…</p>}><EquipmentPage userId={currentUser.id} isAdmin={workspace === "Admin" && userHasPermission(currentUser, "admin.settings")} canFulfill={workspace !== "Requester" && userHasPermission(currentUser, "tickets.edit")} canRequest={workspace === "Requester" && userHasPermission(currentUser, "tickets.create")} /></Suspense> : activeNav === "Reports" && workspace !== "Requester" ? <Suspense fallback={<p role="status">Loading…</p>}><ReportsPage workspace={workspace} /></Suspense> : activeNav === "My profile" ? <>
            <UserProfilePage user={currentUser} notice={accountMethodNotice} onNoticeDismiss={() => setAccountMethodNotice("")} onUserUpdated={updateProfileUser} onPasswordUpdated={updateCurrentUser} />
          </> : activeNav === "Saved views" ? <>
            <AdminSavedViewsPage savedViews={savedViews} organizationSavedViews={organizationSavedViews} customSavedViews={customSavedViews} disabledOrganizationViewIds={disabledOrganizationViewIds} isPersonalized={isSavedViewsPersonalized} onSavedViewsSaved={applySavedViews} />
          </> : activeNav === "Settings" ? <>
            <Suspense fallback={<p role="status">Loading…</p>}><AdminSettingsPage onBrandingUpdated={setBranding} organizationSavedViews={organizationSavedViews} onSavedViewsSaved={applySavedViews} canManageSettings={!currentUser || userHasPermission(currentUser, "admin.settings")} canManageBranding={!currentUser || userHasPermission(currentUser, "admin.branding")} /></Suspense>
          </> : activeNav === "Automation" ? <AdminAutomationPage /> : activeNav === "Forms & categories" ? <>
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
            {currentUser && isDashboardLoading && !overview && <section className="dashboard-state" role="status">Loading overview…</section>}
            {currentUser && dashboardError && !isDashboardLoading && <section className="dashboard-state dashboard-state-error" role="alert"><div><strong>Overview update failed</strong><p>{dashboardError}{overview ? " Showing the last available data." : ""}</p></div><button className="quiet-button" onClick={() => setDashboardRetry((value) => value + 1)}>Try again</button></section>}
            {overview && <>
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
                  <div className="panel-heading"><div><h2>Ticket volume</h2><p>Requests over the last {volumeRange} days</p></div><label className="range-select-label"><span className="sr-only">Ticket volume period</span><select className="range-select" aria-label="Ticket volume period" value={volumeRange} onChange={(event) => setVolumeRange(Number(event.target.value) as 7 | 30)}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select><ChevronDown size={14} aria-hidden="true" /></label></div>
                  <div className="chart-legend"><span><i className="legend-dot legend-dot-black" /> Tickets created</span><span><i className="legend-dot legend-dot-blue" /> Tickets resolved</span></div>
                  <div className="chart-wrap" aria-label="Ticket volume over the last 30 days">
                    <div className="chart-y-labels">{chartTicks.map((tick, index) => <span key={index}>{tick}</span>)}</div>
                    {hasVolume ? <>
                      <svg className="volume-chart" viewBox="0 0 580 180" role="img" aria-label="Line chart comparing tickets created and resolved" preserveAspectRatio="none">
                        <defs><linearGradient id="ticket-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--chart-area)" stopOpacity="0.5" /><stop offset="100%" stopColor="var(--chart-area)" stopOpacity="0" /></linearGradient></defs>
                        <path className="chart-gridline" d="M0 6H580 M0 48H580 M0 90H580 M0 132H580 M0 174H580" />
                        <path className="chart-area" d={createdAreaPath} />
                        <path className="chart-line chart-line-primary" d={createdPath} />
                        <path className="chart-line chart-line-secondary" d={resolvedPath} />
                      </svg>
                    </> : <div className="chart-empty-state">No ticket volume in this period.</div>}
                    <div className="chart-x-labels">{volumeLabels.map((day, index) => <span key={`${day.date}-${index}`}>{index === volumeLabels.length - 1 ? "Today" : shortDate(day.date)}</span>)}</div>
                  </div>
                </article>

                <article className="panel priority-panel">
                  <div className="panel-heading"><div><h2>By priority</h2><p>Open requests by level</p></div></div>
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
            <div className="panel-heading queue-heading"><div><h2>{workspace === "Requester" ? "Your requests" : activeNav === "Overview" ? "Team queue" : pageHeading}</h2><p>{workspace === "Requester" ? "Recent activity on your IT requests" : "Tickets that may need your attention"}</p></div></div>
            {bulkResult && <p className="bulk-ticket-result" role="status">{bulkResult}</p>}
            {currentUser && workspace !== "Requester" && (userHasPermission(currentUser, "tickets.change_status") || userHasPermission(currentUser, "tickets.edit") || userHasPermission(currentUser, "tickets.assign")) && selectedTicketIds.length > 0 && <BulkTicketActions key={`${currentUser.id}:${workspace}`} workspace={workspace} permissions={currentUser.permissions ?? []} tickets={tickets.filter((ticket) => selectedTicketIds.includes(ticket.id))} onComplete={(ids, message) => { setBulkResult(message); setSelectedTicketIds((current) => current.filter((id) => !ids.includes(id))); if (ids.length) { setTicketReload((value) => value + 1); setDashboardRetry((value) => value + 1); } }} />}
            {ticketDataError && currentUser && <div className="ticket-data-error" role="alert">{ticketDataError}</div>}
            <div className="ticket-table-wrap">
              <table className={"ticket-table " + (workspace === "Requester" ? "ticket-table-requester" : "")}>
                <thead><tr>{workspace !== "Requester" && <th className="checkbox-cell"><input aria-label="Select all tickets on this page" type="checkbox" checked={isPageFullySelected} ref={(input) => { if (input) input.indeterminate = selectedOnPageCount > 0 && !isPageFullySelected; }} onChange={(event) => setSelectedTicketIds((current) => event.target.checked ? [...new Set([...current, ...pageTickets.map((ticket) => ticket.id)])] : current.filter((id) => !pageTickets.some((ticket) => ticket.id === id)))} /></th>}<th>Ticket</th>{workspace !== "Requester" && <><th>Requester</th><th>Team</th></>}<th>Priority</th><th>Status</th><th>Updated</th></tr></thead>
                <tbody>
                  {isTicketListLoading && tickets.length === 0 && <tr><td colSpan={workspace === "Requester" ? 4 : 8} className="empty-state">Loading tickets…</td></tr>}
                  {pageTickets.map((ticket) => (
                    <tr key={ticket.id}>
                      {workspace !== "Requester" && <td className="checkbox-cell"><input aria-label={"Select " + ticket.id} type="checkbox" checked={selectedTicketIds.includes(ticket.id)} onChange={(event) => setSelectedTicketIds((current) => event.target.checked ? [...current, ticket.id] : current.filter((id) => id !== ticket.id))} /></td>}
                      <td><div className="ticket-cell"><span className="ticket-id">{ticket.id}</span><button type="button" className="ticket-open-button" onClick={() => setSelectedTicketId(ticket.id)}>{ticket.subject}</button></div></td>
                      {workspace !== "Requester" && <><td><div className="requester-cell"><span className="user-avatar table-avatar">{ticket.initials}</span><span>{ticket.requester}</span></div></td>
                      <td><span className="team-cell">{ticket.team}</span></td></>}
                      <td><PriorityBadge priority={ticket.priority} /></td><td><StatusLabel status={ticket.status} /></td>
                      <td><span className="updated-cell">{ticket.updated}</span></td>
                    </tr>
                  ))}
                  {!isTicketListLoading && visibleTickets.length === 0 && <tr><td colSpan={workspace === "Requester" ? 4 : 7} className="empty-state">{ticketDataError ? "The queue is unavailable." : currentUser ? "No tickets in this view yet." : "No tickets match this view."}</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="ticket-mobile-list" role="list" aria-label={workspace === "Requester" ? "Your requests" : "Tickets"}>
              {isTicketListLoading && tickets.length === 0 ? <p className="ticket-mobile-empty" role="status">Loading tickets…</p> : visibleTickets.length === 0 ? <p className="ticket-mobile-empty">{ticketDataError ? "The queue is unavailable." : currentUser ? "No tickets in this view yet." : "No tickets match this view."}</p> : pageTickets.map((ticket) => (
                <article className="ticket-mobile-card" role="listitem" key={ticket.id}>
                  {workspace !== "Requester" && <label className="mobile-ticket-selection"><input type="checkbox" checked={selectedTicketIds.includes(ticket.id)} onChange={(event) => setSelectedTicketIds((current) => event.target.checked ? [...new Set([...current, ticket.id])] : current.filter((id) => id !== ticket.id))} /> Select {ticket.id}</label>}
                  <div className="ticket-mobile-meta"><span className="ticket-id">{ticket.id}</span><span className="updated-cell">{ticket.updated}</span></div>
                  <button type="button" className="ticket-mobile-subject" onClick={() => setSelectedTicketId(ticket.id)}>{ticket.subject}</button>
                  {workspace !== "Requester" && <div className="ticket-mobile-context"><span className="ticket-mobile-requester"><span className="user-avatar table-avatar">{ticket.initials}</span>{ticket.requester}</span><span>{ticket.team}</span></div>}
                  <div className="ticket-mobile-status"><PriorityBadge priority={ticket.priority} /><StatusLabel status={ticket.status} /></div>
                </article>
              ))}
            </div>
            <div className="table-footer">
              {activeNav !== "Overview" && <select aria-label="Tickets per page" value={queueSize} onChange={event => { setQueueSize(Number(event.target.value)); setTicketPage(1); setSelectedTicketIds([]); }}>{[25,50,100].map(size => <option key={size} value={size}>{size} per page</option>)}</select>}
              <span>{workspace !== "Requester" && selectedOnPageCount > 0 ? `${selectedOnPageCount} selected on this page · ` : ""}Showing {displayedTicketStart}{displayedTicketEnd > displayedTicketStart ? `–${displayedTicketEnd}` : ""} of {currentUser?ticketTotal:visibleTickets.length} tickets</span>
              {workspace !== "Requester" && selectedOnPageCount > 0 && <button type="button" className="quiet-button ticket-selection-clear" onClick={() => setSelectedTicketIds((current) => current.filter((id) => !pageTickets.some((ticket) => ticket.id === id)))}>Clear selection</button>}
              {ticketPageCount > 1 && <div className="pagination" aria-label="Ticket list pagination">
                <button type="button" aria-label="Previous page" onClick={() => {setSelectedTicketIds([]);setTicketPage(currentTicketPage - 1);}} disabled={currentTicketPage === 1}>‹</button>
                {visiblePageNumbers.map((page) => <button
                  type="button"
                  key={page}
                  aria-label={`Go to page ${page}`}
                  aria-current={currentTicketPage === page ? "page" : undefined}
                  className={currentTicketPage === page ? "page-active" : ""}
                  onClick={() => {setSelectedTicketIds([]);setTicketPage(page);}}
                >{page}</button>)}
                <button type="button" aria-label="Next page" onClick={() => {setSelectedTicketIds([]);setTicketPage(currentTicketPage + 1);}} disabled={currentTicketPage === ticketPageCount}>›</button>
              </div>}
            </div>
          </section>
          </>}
        </main>
      </section>

      {showUpdateDetails && canCheckUpdates && <AdminCreateModal title="HelpDesk updates" eyebrow="SERVER" description="Review release availability and notification preferences." onClose={()=>setShowUpdateDetails(false)}><UpdatesCard initiallyOpen /></AdminCreateModal>}
      <Tutorial workspace={workspace} enabled={Boolean(currentUser && authView==="workspace")} replay={tutorialReplay} navigate={(page,guide)=>{
        const target=(guide[0]!.toUpperCase()+guide.slice(1)) as Workspace;
        if(!currentUser||!userCanUseWorkspace(currentUser,target))return;
        if(!navByWorkspace[target].some(g=>g.links.some(l=>l.label===page)))return;
        if(target!==workspace)changeWorkspace(target);
        setActiveNav(page);setSelectedTicketId(null);setIsMobileNavOpen(false);
      }} />
      {isNotificationsOpen && <button type="button" className="notification-scrim" aria-label="Close notifications" onClick={toggleNotifications} />}
      {isNotificationsOpen && <aside id="notifications-rail" className="activity-rail notification-drawer" role="dialog" aria-modal="true" aria-labelledby="notifications-heading" onKeyDown={(event) => { if (event.key === "Escape") toggleNotifications();
        if (event.key === "Tab") {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, a[href], [tabindex='0']")).filter(node => node.getClientRects().length);
          const first = controls[0], last = controls[controls.length - 1];
          if (first && last && document.activeElement === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          }
        } }}>
        <section className="rail-section activity-section">
            <div className="rail-heading"><div><h2 id="notifications-heading">Notifications</h2><p>Recent updates from tickets you can access.</p></div><button className="icon-button rail-close" type="button" aria-label="Close notifications" autoFocus onClick={toggleNotifications}><X size={16} /></button></div>
            <NotificationList releaseNotice={releaseNotice} onReleaseRead={()=>void readReleaseNotice()} onReleaseOpen={()=>{setIsNotificationsOpen(false);setShowUpdateDetails(true);}} items={notifications.items} error={notifications.error} onRead={notifications.markRead} onOpen={async (item) => {
              if (!currentUser) return false;
              if (item.eventKey === "equipment_approval_requested") { setActiveNav("Equipment"); toggleNotifications(); return true; }
              const id = item.ticketId;
              const accountId = currentUser.id;
              const candidates = [workspace, ...(["Requester", "Agent", "Admin"] as Workspace[]).filter(value => value !== workspace)].filter(value => userCanUseWorkspace(currentUser, value));
              try {
                for (const target of candidates) {
                  const response = await fetch(`/api/tickets/${encodeURIComponent(id)}?workspace=${target.toLowerCase()}`, { credentials: "same-origin" });
                  if (notificationAccountRef.current !== accountId) return false;
                  if (response.status === 403 || response.status === 404) continue;
                  if (!response.ok) throw new Error("That ticket is unavailable. Refresh and try again.");
                  const payload = await response.json() as { ticket: ApiTicket };
                  if (notificationAccountRef.current !== accountId) return false;
                  const ticket = fromApiTicket(payload.ticket);
                  changeWorkspace(target);
                  setActiveNav(target === "Requester" ? "My requests" : "All tickets");
                  setTickets(current => current.some(item => item.apiId === ticket.apiId) ? current.map(item => item.apiId === ticket.apiId ? ticket : item) : [ticket, ...current]);
                  setSelectedTicketId(ticket.id);
                  setTicketDataError("");
                  toggleNotifications();
                  return true;
                }
                throw new Error("That ticket was removed or is no longer available to your account.");
              } catch (error) {
                if (notificationAccountRef.current !== accountId) return false;
                throw error;
              }
            }} />
        </section>
      </aside>}

      {isNewTicketOpen && (
        <div className="modal-backdrop" role="presentation">
          <section className="request-modal" role="dialog" aria-modal="true" aria-labelledby="new-request-title">
            <div className="modal-header"><div><span className="modal-kicker">NEW TICKET</span><h2 id="new-request-title">Submit an IT request</h2><p>Tell us what you need help with.</p></div><button className="icon-button modal-close" disabled={isCreatingTicket} onClick={closeNewTicketForm} aria-label="Close request form"><X size={18} /></button></div>
            <form id="new-request-form" onSubmit={createTicket} className="request-form">
              <label className="form-field"><span>Request title <b>*</b></span><input autoFocus required maxLength={120} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Briefly describe what you need" /></label>
              <KnowledgeSuggestions search={subject.trim() || selectedCategory.name} workspace={workspace} />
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
