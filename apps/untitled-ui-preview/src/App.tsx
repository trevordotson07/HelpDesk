import { useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import NorthstarMark from "./assets/northstar-mark.svg";
import alexAvatar from "./assets/placeholder-avatars/alex.png";
import ethanAvatar from "./assets/placeholder-avatars/ethan.jpg";
import jordanAvatar from "./assets/placeholder-avatars/jordan.png";
import mayaAvatar from "./assets/placeholder-avatars/maya.jpg";
import oliviaAvatar from "./assets/placeholder-avatars/olivia.jpg";
import samAvatar from "./assets/placeholder-avatars/sam.jpg";
import { UuiIcon } from "./components/UuiIcon";
import type { UuiIconName } from "./components/UuiIcon";
import "./App.css";

type Priority = "Urgent" | "High" | "Normal" | "Low";
type Status = "New" | "In progress" | "Waiting on requester" | "Resolved" | "Closed";
type QueueFilter = "all" | "mine" | "unassigned" | "urgent" | "closed";
type SidebarPage = "Overview" | "All tickets" | "My work" | "Unassigned" | "Closed";

type Ticket = {
  id: string;
  title: string;
  requester: string;
  email: string;
  avatar: string;
  priority: Priority;
  status: Status;
  team: string;
  assignee: string | null;
  assigneeAvatar: string | null;
  updated: string;
  attachments: number;
};

const initialTickets: Ticket[] = [
  {
    id: "HD-1048",
    title: "Laptop replacement for design team",
    requester: "Maya Patel",
    email: "maya.patel@northstar.example",
    avatar: mayaAvatar,
    priority: "Urgent",
    status: "New",
    team: "IT Support",
    assignee: null,
    assigneeAvatar: null,
    updated: "8 min ago",
    attachments: 2,
  },
  {
    id: "HD-1047",
    title: "New starter equipment · Jordan Lee",
    requester: "Jordan Lee",
    email: "jordan.lee@northstar.example",
    avatar: jordanAvatar,
    priority: "High",
    status: "In progress",
    team: "IT Support",
    assignee: "Alex Morgan",
    assigneeAvatar: alexAvatar,
    updated: "22 min ago",
    attachments: 0,
  },
  {
    id: "HD-1046",
    title: "Docking station for home office",
    requester: "Ethan Brooks",
    email: "ethan.brooks@northstar.example",
    avatar: ethanAvatar,
    priority: "Normal",
    status: "Waiting on requester",
    team: "IT Support",
    assignee: "Maya Patel",
    assigneeAvatar: mayaAvatar,
    updated: "1 hr ago",
    attachments: 1,
  },
  {
    id: "HD-1045",
    title: "Monitor request for conference room",
    requester: "Sam Rivera",
    email: "sam.rivera@northstar.example",
    avatar: samAvatar,
    priority: "Normal",
    status: "New",
    team: "IT Support",
    assignee: null,
    assigneeAvatar: null,
    updated: "2 hrs ago",
    attachments: 0,
  },
  {
    id: "HD-1044",
    title: "Replacement headset",
    requester: "Olivia Chen",
    email: "olivia.chen@northstar.example",
    avatar: oliviaAvatar,
    priority: "Low",
    status: "In progress",
    team: "IT Support",
    assignee: "Alex Morgan",
    assigneeAvatar: alexAvatar,
    updated: "3 hrs ago",
    attachments: 0,
  },
  {
    id: "HD-1043",
    title: "Laptop return kit",
    requester: "People Operations",
    email: "people@northstar.example",
    avatar: NorthstarMark,
    priority: "Low",
    status: "Closed",
    team: "IT Support",
    assignee: "Ethan Brooks",
    assigneeAvatar: ethanAvatar,
    updated: "Yesterday",
    attachments: 0,
  },
];

const rangeOptions = ["12 months", "30 days", "7 days", "24 hours"] as const;
const priorityOptions: Priority[] = ["Urgent", "High", "Normal", "Low"];

const sidebarNavigation: { label: SidebarPage; icon: UuiIconName; count?: string; filter: QueueFilter }[] = [
  { label: "Overview", icon: "home", filter: "all" },
  { label: "All tickets", icon: "ticket", count: "24", filter: "all" },
  { label: "My work", icon: "userCheck", count: "8", filter: "mine" },
  { label: "Unassigned", icon: "inbox", count: "6", filter: "unassigned" },
  { label: "Closed", icon: "archive", filter: "closed" },
];

const priorityClass: Record<Priority, string> = {
  Urgent: "urgent",
  High: "high",
  Normal: "normal",
  Low: "low",
};

const statusClass: Record<Status, string> = {
  New: "new",
  "In progress": "in-progress",
  "Waiting on requester": "waiting",
  Resolved: "resolved",
  Closed: "closed",
};

function App() {
  const [tickets, setTickets] = useState(initialTickets);
  const [activePage, setActivePage] = useState<SidebarPage>("Overview");
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedRange, setSelectedRange] = useState<(typeof rangeOptions)[number]>("30 days");
  const [priorityFilter, setPriorityFilter] = useState<Priority | "All priorities">("All priorities");
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isTicketModalOpen, setIsTicketModalOpen] = useState(false);
  const [selectedTickets, setSelectedTickets] = useState<string[]>([]);
  const [requesterName, setRequesterName] = useState("");
  const [requestTitle, setRequestTitle] = useState("");
  const [equipmentType, setEquipmentType] = useState("Laptop");
  const [requestPriority, setRequestPriority] = useState<Priority>("Normal");
  const [requestReason, setRequestReason] = useState("");
  const [notice, setNotice] = useState("");
  const visibleTickets = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return tickets.filter((ticket) => {
      const matchesQueue =
        queueFilter === "all" ||
        (queueFilter === "mine" && ticket.assignee === "Alex Morgan") ||
        (queueFilter === "unassigned" && !ticket.assignee) ||
        (queueFilter === "urgent" && ticket.priority === "Urgent") ||
        (queueFilter === "closed" && ticket.status === "Closed");
      const matchesPriority = priorityFilter === "All priorities" || ticket.priority === priorityFilter;
      const matchesSearch =
        !normalizedSearch ||
        [ticket.id, ticket.title, ticket.requester, ticket.email, ticket.status, ticket.team]
          .join(" ")
          .toLowerCase()
          .includes(normalizedSearch);
      return matchesQueue && matchesPriority && matchesSearch;
    });
  }, [priorityFilter, queueFilter, search, tickets]);

  const showNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  };

  const handleNavigation = (page: SidebarPage, filter: QueueFilter) => {
    setActivePage(page);
    setQueueFilter(filter);
    setSelectedTickets([]);
    setPriorityFilter("All priorities");
  };

  const handleCreateTicket = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = requesterName.trim();
    const title = requestTitle.trim();
    if (!name || !title) return;

    const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toLowerCase()).join("");
    const nextTicket: Ticket = {
      id: `HD-${1049 + tickets.length - initialTickets.length}`,
      title,
      requester: name,
      email: `${initials || "requester"}@northstar.example`,
      avatar: alexAvatar,
      priority: requestPriority,
      status: "New",
      team: "IT Support",
      assignee: null,
      assigneeAvatar: null,
      updated: "Just now",
      attachments: 0,
    };
    setTickets((current) => [nextTicket, ...current]);
    setActivePage("All tickets");
    setQueueFilter("all");
    setPriorityFilter("All priorities");
    setSearch("");
    setSelectedTickets([]);
    setRequesterName("");
    setRequestTitle("");
    setRequestReason("");
    setEquipmentType("Laptop");
    setRequestPriority("Normal");
    setIsTicketModalOpen(false);
    showNotice("Sample equipment request added to this preview.");
  };

  const handleSelectAll = () => {
    setSelectedTickets((current) =>
      current.length === visibleTickets.length ? [] : visibleTickets.map((ticket) => ticket.id),
    );
  };

  const toggleTicket = (ticketId: string) => {
    setSelectedTickets((current) =>
      current.includes(ticketId) ? current.filter((id) => id !== ticketId) : [...current, ticketId],
    );
  };

  const isOverview = activePage === "Overview";
  const queueHeading = isOverview
    ? "Recent tickets"
    : activePage === "My work"
      ? "My tickets"
      : activePage === "Unassigned"
        ? "Unassigned tickets"
        : activePage;

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <a className="brand-lockup" href="#overview" onClick={(event) => { event.preventDefault(); handleNavigation("Overview", "all"); }}>
          <span className="brand-mark"><UuiIcon name="layers" size={22} /></span>
          <span className="brand-copy"><strong>HelpDesk</strong><small>Tech Ticketing</small></span>
        </a>

        <button className="workspace-switcher" type="button" onClick={() => showNotice("Organization switching is available in the full app.")}>
          <span className="workspace-logo"><img src={NorthstarMark} alt="" /></span>
          <span className="workspace-copy"><strong>Northstar</strong><small>IT workspace</small></span>
          <UuiIcon name="chevronDown" size={18} className="muted-icon" />
        </button>

        <label className="sidebar-search">
          <UuiIcon name="search" size={18} />
          <input aria-label="Search tickets" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />
          <kbd>⌘ K</kbd>
        </label>

        <nav className="sidebar-nav">
          <p className="nav-section-label">Workspace</p>
          {sidebarNavigation.map(({ label, icon, count, filter }) => (
            <button
              key={label}
              type="button"
              className={`nav-item ${activePage === label ? "is-active" : ""}`}
              onClick={() => handleNavigation(label, filter)}
              aria-current={activePage === label ? "page" : undefined}
            >
              <UuiIcon name={icon} size={20} />
              <span>{label}</span>
              {count && <span className="nav-count">{count}</span>}
            </button>
          ))}

          <div className="nav-section-heading">
            <p className="nav-section-label">Teams</p>
            <button className="quiet-icon-button compact-icon-button" type="button" aria-label="Add a team" onClick={() => showNotice("Team management is available in the full app.")}>
              <UuiIcon name="plus" size={17} />
            </button>
          </div>
          <button className="nav-item team-item" type="button" onClick={() => handleNavigation("All tickets", "all")}>
            <span className="team-color-dot" />
            <span>IT Support</span>
            <span className="nav-count">24</span>
          </button>

          <p className="nav-section-label nav-spaced-label">Manage</p>
          <button className="nav-item" type="button" onClick={() => showNotice("Organization settings are available in the full app.")}>
            <UuiIcon name="settings" size={20} />
            <span>Settings</span>
          </button>
        </nav>

        <div className="sidebar-bottom">
          <button className="support-card" type="button" onClick={() => showNotice("Help and setup guides will be available here.")}>
            <span className="support-card-icon"><UuiIcon name="lifeBuoy" size={19} /></span>
            <span><strong>Need a hand?</strong><small>Visit the help center</small></span>
            <UuiIcon name="arrowUpRight" size={16} className="support-arrow" />
          </button>
          <div className="profile-row">
            <Avatar src={alexAvatar} name="Alex Morgan" className="profile-avatar" />
            <span className="profile-copy"><strong>Alex Morgan</strong><small>IT Administrator</small></span>
            <button className="quiet-icon-button profile-menu-button" type="button" aria-label="Account menu" onClick={() => showNotice("Account settings preview.")}>
              <UuiIcon name="dotsHorizontal" size={19} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-shell">
        <header className="mobile-topbar">
          <button className="quiet-icon-button mobile-menu-button" type="button" aria-label="Open navigation" onClick={() => showNotice("Navigation is available from the menu in the full app.")}>
            <UuiIcon name="menu" size={21} />
          </button>
          <span className="mobile-brand"><span className="brand-mark"><UuiIcon name="layers" size={20} /></span><strong>HelpDesk</strong></span>
          <button className="quiet-icon-button" type="button" aria-label="Notifications" onClick={() => showNotice("You are all caught up.")}>
            <UuiIcon name="bell" size={20} />
          </button>
        </header>

        <main className="page-content">
          <div className="breadcrumbs"><span>Workspace</span><span className="breadcrumb-divider">/</span><strong>{isOverview ? "Dashboard" : activePage}</strong></div>
          <header className="page-heading">
            <div>
              <div className="page-eyebrow"><span className="eyebrow-dot" /> IT SUPPORT</div>
              <h1>{isOverview ? "Dashboard" : activePage}</h1>
              <p>{isOverview ? "Here’s what’s happening across your IT queue." : "Review equipment requests and keep work moving."}</p>
            </div>
            <button className="button button-primary new-ticket-button" type="button" onClick={() => setIsTicketModalOpen(true)}>
              <UuiIcon name="plus" size={19} />
              <span>New ticket</span>
            </button>
          </header>

          <div className="dashboard-toolbar">
            <div className="range-tabs" role="tablist" aria-label="Dashboard date range">
              {rangeOptions.map((range) => (
                <button key={range} type="button" role="tab" aria-selected={selectedRange === range} className={selectedRange === range ? "is-selected" : ""} onClick={() => setSelectedRange(range)}>
                  {range}
                </button>
              ))}
            </div>
            <div className="toolbar-actions">
              <button className="button button-secondary date-button" type="button" onClick={() => showNotice("The date picker is available in the full app.")}>
                <UuiIcon name="calendar" size={17} /><span>Nov 01 – Nov 30, 2026</span><UuiIcon name="chevronDown" size={16} />
              </button>
              <button className="button button-secondary filter-control" type="button" aria-expanded={isFilterOpen} onClick={() => setIsFilterOpen((open) => !open)}>
                <UuiIcon name="filter" size={18} /><span>Filters</span>
                {priorityFilter !== "All priorities" && <span className="filter-indicator" />}
              </button>
              {isFilterOpen && (
                <div className="filter-popover">
                  <label htmlFor="priority-filter">Priority</label>
                  <select id="priority-filter" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as Priority | "All priorities")}>
                    <option>All priorities</option>{priorityOptions.map((priority) => <option key={priority}>{priority}</option>)}
                  </select>
                  <button type="button" className="filter-clear" onClick={() => { setPriorityFilter("All priorities"); setIsFilterOpen(false); }}>Clear filters</button>
                </div>
              )}
            </div>
          </div>

          <section className="overview-grid" aria-label="Ticket activity overview">
            <article className="chart-card">
              <div className="chart-card-header">
                <div><h2>Ticket volume</h2><p>New and resolved requests over time</p></div>
                <button className="quiet-icon-button" type="button" aria-label="More chart options" onClick={() => showNotice("Chart options preview.")}><UuiIcon name="dotsHorizontal" size={20} /></button>
              </div>
              <div className="chart-stat-row">
                <div><strong>186</strong><span>tickets this month</span></div>
                <span className="chart-growth"><UuiIcon name="trendUp" size={16} /> 12.8% <small>vs. last month</small></span>
              </div>
              <div className="chart-plot" role="img" aria-label="Ticket volume trend increasing through the month">
                <svg viewBox="0 0 820 220" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <linearGradient id="ticket-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#7F56D9" stopOpacity=".16" /><stop offset="100%" stopColor="#7F56D9" stopOpacity="0" /></linearGradient>
                  </defs>
                  {[26, 74, 122, 170].map((y) => <line key={y} x1="0" x2="820" y1={y} y2={y} className="chart-gridline" />)}
                  <path className="chart-area" d="M0 145 C36 143 35 130 74 132 S119 121 150 127 S196 104 229 114 S275 92 308 106 S355 88 390 99 S431 72 465 83 S502 69 538 78 S576 56 613 70 S653 51 688 62 S727 44 758 54 S792 43 820 37 V220 H0 Z" />
                  <path className="chart-line" d="M0 145 C36 143 35 130 74 132 S119 121 150 127 S196 104 229 114 S275 92 308 106 S355 88 390 99 S431 72 465 83 S502 69 538 78 S576 56 613 70 S653 51 688 62 S727 44 758 54 S792 43 820 37" />
                  <circle className="chart-point" cx="820" cy="37" r="4.5" />
                </svg>
                <div className="chart-months" aria-hidden="true"><span>Jun</span><span>Jul</span><span>Aug</span><span>Sep</span><span>Oct</span><span>Nov</span></div>
              </div>
              <div className="chart-legend"><span><i className="legend-dot legend-purple" /> New tickets</span><span><i className="legend-dot legend-green" /> Resolved</span><span className="chart-updated">Updated just now</span></div>
            </article>

            <aside className="overview-rail">
              <article className="rail-card queue-health-card">
                <div className="card-section-heading"><div><h2>Queue health</h2><p>Current team workload</p></div><button className="quiet-icon-button" type="button" aria-label="Queue health options" onClick={() => showNotice("Queue health options preview.")}><UuiIcon name="dotsHorizontal" size={19} /></button></div>
                <div className="health-metric"><span className="health-icon health-icon-purple"><UuiIcon name="inbox" size={17} /></span><span><strong>24</strong><small>Open tickets</small></span><span className="health-trend">+4</span></div>
                <div className="health-metric"><span className="health-icon health-icon-red"><UuiIcon name="alertCircle" size={17} /></span><span><strong>2</strong><small>Urgent</small></span><span className="health-caption">Needs action</span></div>
                <div className="health-metric"><span className="health-icon health-icon-amber"><UuiIcon name="clock" size={17} /></span><span><strong>6</strong><small>Unassigned</small></span><span className="health-caption">In team queue</span></div>
                <div className="sla-summary"><div><span>SLA met this month</span><strong>94%</strong></div><div className="progress-track"><span style={{ width: "94%" }} /></div><small>Target response time is on track</small></div>
              </article>

              <article className="rail-card agent-card">
                <div className="card-section-heading"><div><h2>Top agents</h2><p>Most active this week</p></div><button className="quiet-icon-button" type="button" aria-label="View all agents" onClick={() => showNotice("Agent directory preview.")}><UuiIcon name="arrowUpRight" size={18} /></button></div>
                <AgentRow src={alexAvatar} name="Alex Morgan" tickets="18 tickets" online />
                <AgentRow src={mayaAvatar} name="Maya Patel" tickets="14 tickets" online />
                <AgentRow src={ethanAvatar} name="Ethan Brooks" tickets="11 tickets" />
              </article>
            </aside>
          </section>

          <section className="quick-actions" aria-labelledby="quick-actions-title">
            <div className="section-heading"><div><h2 id="quick-actions-title">Quick actions</h2><p>Jump into the most common tasks.</p></div><button className="quiet-icon-button" type="button" aria-label="More quick actions" onClick={() => showNotice("Quick action options preview.")}><UuiIcon name="dotsHorizontal" size={20} /></button></div>
            <div className="quick-action-grid">
              <button className="quick-action-card" type="button" onClick={() => setIsTicketModalOpen(true)}>
                <span className="quick-action-icon quick-action-icon-purple"><UuiIcon name="laptop" size={21} /></span>
                <span className="quick-action-copy"><strong>Create equipment request</strong><small>Request a laptop, monitor, or other equipment.</small></span>
                <UuiIcon name="arrowUpRight" size={18} className="quick-action-arrow" />
              </button>
              <button className="quick-action-card" type="button" onClick={() => showNotice("The request form builder is available in the full app.")}>
                <span className="quick-action-icon quick-action-icon-blue"><UuiIcon name="settings" size={21} /></span>
                <span className="quick-action-copy"><strong>Customize request form</strong><small>Adjust fields to match your organization.</small></span>
                <UuiIcon name="arrowUpRight" size={18} className="quick-action-arrow" />
              </button>
            </div>
          </section>

          <section className="ticket-panel" aria-labelledby="ticket-panel-title">
            <div className="ticket-panel-header">
              <div className="ticket-panel-title"><h2 id="ticket-panel-title">{queueHeading}</h2><span className="count-badge">{isOverview ? "24" : visibleTickets.length}</span><p>Keep equipment requests moving across your team.</p></div>
              <div className="ticket-panel-actions">
                {selectedTickets.length > 0 && <span className="selection-count">{selectedTickets.length} selected</span>}
                <button className="button button-secondary compact-button" type="button" onClick={() => showNotice("Queue view options preview.")}><UuiIcon name="filter" size={17} /><span>Manage view</span></button>
                <button className="quiet-icon-button" type="button" aria-label="More ticket actions" onClick={() => showNotice("Ticket actions preview.")}><UuiIcon name="dotsHorizontal" size={20} /></button>
              </div>
            </div>
            <div className="ticket-panel-toolbar">
              <div className="queue-tabs" role="tablist" aria-label="Filter ticket list">
                <button type="button" role="tab" aria-selected={queueFilter === "all"} className={queueFilter === "all" ? "is-selected" : ""} onClick={() => setQueueFilter("all")}>All tickets <span>24</span></button>
                <button type="button" role="tab" aria-selected={queueFilter === "unassigned"} className={queueFilter === "unassigned" ? "is-selected" : ""} onClick={() => setQueueFilter("unassigned")}>Unassigned <span>6</span></button>
                <button type="button" role="tab" aria-selected={queueFilter === "urgent"} className={queueFilter === "urgent" ? "is-selected" : ""} onClick={() => setQueueFilter("urgent")}>Urgent <span>2</span></button>
              </div>
              <label className="table-search"><UuiIcon name="search" size={17} /><input aria-label="Filter visible tickets" placeholder="Search tickets" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>⌘ F</kbd></label>
            </div>

            {visibleTickets.length > 0 ? (
              <>
                <div className="table-scroll">
                  <table className="ticket-table">
                  <thead><tr>
                    <th className="select-column"><input aria-label="Select all tickets" type="checkbox" checked={visibleTickets.length > 0 && selectedTickets.length === visibleTickets.length} onChange={handleSelectAll} /></th>
                    <th>Ticket</th><th>Requester</th><th>Priority</th><th>Team &amp; assignee</th><th>Status</th><th>Updated</th>
                  </tr></thead>
                  <tbody>
                    {visibleTickets.map((ticket) => (
                      <tr key={ticket.id} className={selectedTickets.includes(ticket.id) ? "is-row-selected" : ""}>
                        <td className="select-column"><input aria-label={`Select ${ticket.id}`} type="checkbox" checked={selectedTickets.includes(ticket.id)} onChange={() => toggleTicket(ticket.id)} /></td>
                        <td className="ticket-cell"><a href={`#${ticket.id}`} onClick={(event) => { event.preventDefault(); showNotice(`${ticket.id} opened in this UI preview.`); }}><strong>{ticket.title}</strong></a><span>{ticket.id}<i>·</i>Equipment request{ticket.attachments > 0 && <><i>·</i><UuiIcon name="fileAttachment" size={14} />{ticket.attachments}</>}</span></td>
                        <td><div className="person-cell"><Avatar src={ticket.avatar} name={ticket.requester} /><span><strong>{ticket.requester}</strong><small>{ticket.email}</small></span></div></td>
                        <td><Badge tone={`priority-${priorityClass[ticket.priority]}`}><PriorityDot priority={ticket.priority} />{ticket.priority}</Badge></td>
                        <td><div className="assignee-cell">{ticket.assigneeAvatar ? <Avatar src={ticket.assigneeAvatar} name={ticket.assignee ?? ""} size="sm" /> : <span className="unassigned-avatar"><UuiIcon name="user" size={16} /></span>}<span><strong>{ticket.assignee ?? "Unassigned"}</strong><small>{ticket.team}</small></span></div></td>
                        <td><Badge tone={`status-${statusClass[ticket.status]}`}><StatusDot status={ticket.status} />{ticket.status}</Badge></td>
                        <td className="updated-cell">{ticket.updated}</td>
                      </tr>
                    ))}
                  </tbody>
                  </table>
                </div>
                <div className="mobile-ticket-list">
                  {visibleTickets.map((ticket) => (
                    <article className="mobile-ticket-card" key={ticket.id}>
                      <div className="mobile-ticket-card-top"><span className="mobile-ticket-id">{ticket.id}</span><Badge tone={`priority-${priorityClass[ticket.priority]}`}><PriorityDot priority={ticket.priority} />{ticket.priority}</Badge></div>
                      <a href={`#${ticket.id}`} className="mobile-ticket-title" onClick={(event) => { event.preventDefault(); showNotice(`${ticket.id} opened in this UI preview.`); }}>{ticket.title}</a>
                      <div className="mobile-person-line"><Avatar src={ticket.avatar} name={ticket.requester} size="sm" /><span>{ticket.requester}</span><i>·</i><span>{ticket.updated}</span></div>
                      <div className="mobile-ticket-footer"><Badge tone={`status-${statusClass[ticket.status]}`}><StatusDot status={ticket.status} />{ticket.status}</Badge><span className="mobile-team-label"><i />{ticket.team}</span></div>
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <div className="empty-state"><span className="empty-state-icon"><UuiIcon name="search" size={21} /></span><strong>No tickets found</strong><p>Try another search or clear the current filters.</p><button className="button button-secondary" type="button" onClick={() => { setSearch(""); setPriorityFilter("All priorities"); setQueueFilter("all"); }}>Clear filters</button></div>
            )}

            <div className="ticket-panel-footer"><span>Showing <strong>{visibleTickets.length}</strong> of <strong>24</strong> tickets</span><div className="pagination"><button type="button" className="button button-secondary" disabled>Previous</button><span className="page-number">1</span><button type="button" className="button button-secondary" onClick={() => showNotice("Pagination is visual in this preview.")}>Next</button></div></div>
          </section>
          <footer className="page-footer"><span className="footer-check"><UuiIcon name="check" size={14} /></span> You’re viewing the IT Support workspace. <button type="button" onClick={() => showNotice("Workspace appearance settings preview.")}>Customize workspace</button></footer>
        </main>

        <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
          <button type="button" className={activePage === "Overview" ? "is-active" : ""} onClick={() => handleNavigation("Overview", "all")}><UuiIcon name="home" size={20} /><span>Overview</span></button>
          <button type="button" className={activePage === "All tickets" ? "is-active" : ""} onClick={() => handleNavigation("All tickets", "all")}><UuiIcon name="ticket" size={20} /><span>Tickets</span></button>
          <button type="button" className={activePage === "Unassigned" ? "is-active" : ""} onClick={() => handleNavigation("Unassigned", "unassigned")}><UuiIcon name="inbox" size={20} /><span>Queue</span></button>
          <button type="button" onClick={() => showNotice("Organization settings are available in the full app.")}><UuiIcon name="settings" size={20} /><span>Settings</span></button>
        </nav>
      </div>

      {notice && <div className="toast-message" role="status">{notice}</div>}

      {isTicketModalOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsTicketModalOpen(false); }}>
          <section className="ticket-modal" role="dialog" aria-modal="true" aria-labelledby="new-ticket-heading">
            <div className="modal-topline"><span className="modal-icon"><UuiIcon name="packageCheck" size={22} /></span><button className="quiet-icon-button modal-close" type="button" aria-label="Close dialog" onClick={() => setIsTicketModalOpen(false)}><UuiIcon name="xClose" size={20} /></button></div>
            <div className="modal-heading"><h2 id="new-ticket-heading">New equipment request</h2><p>Share a few details so your IT team can get started.</p></div>
            <form className="new-ticket-form" onSubmit={handleCreateTicket}>
              <label>Requester name<input required autoFocus value={requesterName} onChange={(event) => setRequesterName(event.target.value)} placeholder="e.g. Taylor Kim" /></label>
              <div className="form-row">
                <label>Equipment type<select value={equipmentType} onChange={(event) => setEquipmentType(event.target.value)}><option>Laptop</option><option>Monitor</option><option>Headset</option><option>Docking station</option><option>Other equipment</option></select></label>
                <label>Priority<select value={requestPriority} onChange={(event) => setRequestPriority(event.target.value as Priority)}>{priorityOptions.map((priority) => <option key={priority}>{priority}</option>)}</select></label>
              </div>
              <label>What equipment is needed?<input required value={requestTitle} onChange={(event) => setRequestTitle(event.target.value)} placeholder={`e.g. ${equipmentType} for a new starter`} /></label>
              <label>Business reason <span className="optional-label">Optional</span><textarea rows={3} value={requestReason} onChange={(event) => setRequestReason(event.target.value)} placeholder="Add any details that will help the team." /></label>
              <button className="attachment-dropzone" type="button" onClick={() => showNotice("File attachments are available in the full app.")}><span className="attachment-icon"><UuiIcon name="fileAttachment" size={19} /></span><span><strong>Click to upload</strong> or drag and drop<small>PNG, JPG or PDF (max. 20 MB)</small></span></button>
              <div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setIsTicketModalOpen(false)}>Cancel</button><button className="button button-primary" type="submit"><UuiIcon name="plus" size={18} />Create request</button></div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

function Avatar({ src, name, size = "md", className = "" }: { src: string; name: string; size?: "sm" | "md"; className?: string }) {
  return <img className={`avatar avatar-${size} ${className}`} src={src} alt={name} loading="lazy" />;
}

function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

function PriorityDot({ priority }: { priority: Priority }) {
  return <i aria-hidden="true" className={`badge-dot dot-${priorityClass[priority]}`} />;
}

function StatusDot({ status }: { status: Status }) {
  return <i aria-hidden="true" className={`badge-dot dot-${statusClass[status]}`} />;
}

function AgentRow({ src, name, tickets, online = false }: { src: string; name: string; tickets: string; online?: boolean }) {
  return <div className="agent-row"><span className="agent-avatar-wrap"><Avatar src={src} name={name} size="sm" />{online && <i className="online-indicator" />}</span><span className="agent-copy"><strong>{name}</strong><small>{tickets}</small></span><span className="agent-trend"><UuiIcon name="trendUp" size={15} /></span></div>;
}

export default App;
