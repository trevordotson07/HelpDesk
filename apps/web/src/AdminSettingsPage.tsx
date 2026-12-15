import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { CalendarDays, Check, Clock3, Globe2, Mail, Plus, Save, Server, ShieldCheck, Target, Trash2, X } from "lucide-react";
import { AdminBrandingCard, type OrganizationBranding } from "./AdminBrandingCard.js";
import { AdminOrganizationSavedViewsSettings } from "./AdminSavedViewsPage.js";
import { UpdatesCard } from "./UpdatesCard.js";
import { OperationsCard } from "./OperationsCard.js";
import { InboundMailboxCard } from "./InboundMailboxCard.js";
import { TeamsNotificationsCard } from "./TeamsNotificationsCard.js";
import { NotificationDeliveriesCard } from "./NotificationDeliveriesCard.js";
import type { SavedView, SavedViewsResponse } from "./saved-views.js";

interface OrganizationSettings {
  appBaseUrl: string;
  emailTemplates: {
    newTicketSubject: string;
    newTicketBody: string;
    publicReplySubject: string;
    publicReplyBody: string;
    resolvedSubject: string;
    resolvedBody: string;
    closedSubject: string;
    closedBody: string;
    slaAtRiskSubject: string;
    slaAtRiskBody: string;
    slaBreachedSubject: string;
    slaBreachedBody: string;
  };
  notificationRules: {
    newTickets: boolean;
    publicReplies: boolean;
    resolved: boolean;
    closed: boolean;
  };
  autoClose: {
    resolvedHours: number;
    cancelledHours: number;
  };
  retention: {
    ticketInfoDays: number | null;
    attachmentDays: number | null;
    auditLogDays: number | null;
  };
  businessCalendar: {
    mode: "business_hours" | "continuous";
    timeZone: string;
    weeklyHours: Record<Weekday, { enabled: boolean; opensAt: string; closesAt: string }>;
    closures: Array<{ date: string; label: string; repeatsAnnually: boolean }>;
  };
  sla: {
    enabled: boolean;
    pauseWhileWaiting: boolean;
    notifyAtRisk: boolean;
    notifyBreached: boolean;
    responseMinutes: number;
    resolutionMinutes: number;
    warningMinutes: number;
  };
  satisfaction: { enabled: boolean };
  accountAccess: {
    signupMode: "invite_only" | "email_domain_allowlist";
    allowedEmailDomains: string[];
  };
  mfa: { requiredRoles: string[] };
}

const timeZoneOptions = (() => {
  try {
    const supported = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    return ["UTC", ...supported].filter((value, index, values) => values.indexOf(value) === index).sort((a, b) => a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b));
  } catch {
    return ["UTC", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "Europe/London", "Europe/Paris", "Asia/Tokyo", "Australia/Sydney"];
  }
})();

interface SettingsResponse {
  settings: OrganizationSettings;
  smtpConfigured: boolean;
  mfaConfigured: boolean;
  availableMfaRoles: Array<{ key: string; name: string }>;
}

interface SettingsImpactResponse {
  affectedTicketCount: number;
  retention: {
    ticketInfoCount: number;
    attachmentCount: number;
    auditLogCount: number;
  };
}

type RetentionKey = keyof OrganizationSettings["retention"];
type Weekday = "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";
type BusinessCalendarDay = OrganizationSettings["businessCalendar"]["weeklyHours"][Weekday];

const businessDays: Array<{ key: Weekday; label: string }> = [
  { key: "monday", label: "Monday" },
  { key: "tuesday", label: "Tuesday" },
  { key: "wednesday", label: "Wednesday" },
  { key: "thursday", label: "Thursday" },
  { key: "friday", label: "Friday" },
  { key: "saturday", label: "Saturday" },
  { key: "sunday", label: "Sunday" },
];

const retentionFields: Array<{
  key: RetentionKey;
  title: string;
  description: string;
  countKey: keyof SettingsImpactResponse["retention"];
  formatCount: (count: number) => string;
}> = [
  { key: "ticketInfoDays", title: "Ticket information", description: "Ticket details, comments, and ticket activity after the ticket closes.", countKey: "ticketInfoCount", formatCount: (count) => `${count} closed ticket${count === 1 ? "" : "s"}` },
  { key: "attachmentDays", title: "Attachments", description: "Uploaded files after the ticket closes. Files can remain after ticket details are removed.", countKey: "attachmentCount", formatCount: (count) => `${count} attachment${count === 1 ? "" : "s"}` },
  { key: "auditLogDays", title: "Admin audit log", description: "Admin settings changes and system retention actions.", countKey: "auditLogCount", formatCount: (count) => `${count} admin audit log entr${count === 1 ? "y" : "ies"}` },
];

const notificationFields: Array<{
  key: keyof OrganizationSettings["notificationRules"];
  title: string;
  description: string;
}> = [
  { key: "newTickets", title: "New ticket submitted", description: "Send a receipt to the requester and alert agents on the routed team." },
  { key: "publicReplies", title: "Public reply added", description: "Update the ticket team or the requester and ticket followers." },
  { key: "resolved", title: "Ticket resolved", description: "Tell the requester the ticket is resolved and can still be reopened." },
  { key: "closed", title: "Ticket closed", description: "Send one final update after its close period expires." },
];

const emailTemplateGroups = [
  {
    name: "New ticket",
    description: "Sent to the requester and agents on the routed team.",
    subjectKey: "newTicketSubject",
    bodyKey: "newTicketBody",
    placeholders: ["ticket_number", "ticket_title", "ticket_description", "team_name", "priority", "requester_name", "app_url"],
  },
  {
    name: "Public reply",
    description: "Sent to the ticket team, requester, and followers as appropriate.",
    subjectKey: "publicReplySubject",
    bodyKey: "publicReplyBody",
    placeholders: ["ticket_number", "ticket_title", "team_name", "requester_name", "reply_author", "reply_body", "app_url"],
  },
  {
    name: "Ticket resolved",
    description: "Sent to the requester when an agent resolves a ticket.",
    subjectKey: "resolvedSubject",
    bodyKey: "resolvedBody",
    placeholders: ["ticket_number", "ticket_title", "team_name", "requester_name", "close_period", "app_url"],
  },
  {
    name: "Ticket closed",
    description: "Sent to the requester after the auto-close period expires.",
    subjectKey: "closedSubject",
    bodyKey: "closedBody",
    placeholders: ["ticket_number", "ticket_title", "team_name", "requester_name", "app_url", "feedback_invitation"],
  },
  {
    name: "Service target approaching",
    description: "Sent once to admins and responsible agents when a target enters its warning window.",
    subjectKey: "slaAtRiskSubject",
    bodyKey: "slaAtRiskBody",
    placeholders: ["ticket_number", "ticket_title", "team_name", "requester_name", "target_name", "app_url"],
  },
  {
    name: "Service target missed",
    description: "Sent once to admins and responsible agents after a target is missed.",
    subjectKey: "slaBreachedSubject",
    bodyKey: "slaBreachedBody",
    placeholders: ["ticket_number", "ticket_title", "team_name", "requester_name", "target_name", "app_url"],
  },
] as const;

export function AdminSettingsPage({
  onBrandingUpdated,
  organizationSavedViews,
  onSavedViewsSaved,
  canManageSettings = true,
  canManageBranding = true,
}: {
  onBrandingUpdated: (branding: OrganizationBranding) => void;
  organizationSavedViews: SavedView[];
  onSavedViewsSaved: (payload: SavedViewsResponse) => void;
  canManageSettings?: boolean;
  canManageBranding?: boolean;
}) {
  const [settings, setSettings] = useState<OrganizationSettings | null>(null);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [mfaConfigured, setMfaConfigured] = useState(false);
  const [availableMfaRoles, setAvailableMfaRoles] = useState<SettingsResponse["availableMfaRoles"]>([]);
  const [savedMfaRoles, setSavedMfaRoles] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [pendingImpact, setPendingImpact] = useState<SettingsImpactResponse | null>(null);

  useEffect(() => {
    if (!canManageSettings) {
      setIsLoading(false);
      return;
    }
    let active = true;
    fetch("/api/admin/settings", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseMessage(response, "Organization settings could not be loaded."));
        return response.json() as Promise<SettingsResponse>;
      })
      .then((result) => {
        if (!active) return;
        setSettings(result.settings);
        setSmtpConfigured(result.smtpConfigured);
        setMfaConfigured(result.mfaConfigured);
        setAvailableMfaRoles(result.availableMfaRoles);
        setSavedMfaRoles(result.settings.mfa.requiredRoles);
        setError("");
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Organization settings could not be loaded.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => { active = false; };
  }, [canManageSettings]);

  const [settingQuery, setSettingQuery] = useState("");
  const matches = [
    ["branding", "Branding", "logo appearance theme color"],
    ["email", "Email", "smtp alerts notifications"],
    ["teams", "Teams alerts", "microsoft webhook"],
    ["account", "Account access", "signup domain invitations"],
    ["mfa", "Security", "mfa authentication"],
    ["closure", "Ticket closure", "auto close resolved cancelled"],
    ["targets", "Service targets", "sla response resolution"],
    ["schedule", "Business schedule", "hours holidays timezone"],
    ["retention", "Data retention", "storage delete files"],
    ["saved-views", "Saved views", "sidebar shortcuts"],
    ["deliveries", "Deliveries", "failed email retry"],
    ["updates", "Updates", "version release github upgrade"],
    ["operations", "Operations", "backup server health"],
    ["inbound-mail", "Incoming mailbox", "imap graph review"]
  ].filter(([key, label, keywords]) =>
    (key === "branding" ? canManageBranding : canManageSettings) &&
    `${label} ${keywords}`.toLowerCase().includes(settingQuery.trim().toLowerCase())
  );

  function expandSettingsLink(event: MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>(".settings-section-tabs a[href^='#settings-']");
    if (!link) return;
    const section = document.getElementById(link.hash.slice(1));
    if (section instanceof HTMLDetailsElement) section.open = true;
  }

  function updateNotification(key: keyof OrganizationSettings["notificationRules"], checked: boolean) {
    setSettings((current) => current ? {
      ...current,
      notificationRules: { ...current.notificationRules, [key]: checked },
    } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateAutoClose(key: keyof OrganizationSettings["autoClose"], value: number) {
    setSettings((current) => current ? {
      ...current,
      autoClose: { ...current.autoClose, [key]: value },
    } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateEmailTemplate(key: keyof OrganizationSettings["emailTemplates"], value: string) {
    setSettings((current) => current ? {
      ...current,
      emailTemplates: { ...current.emailTemplates, [key]: value },
    } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateRetention(key: RetentionKey, value: number | null) {
    setSettings((current) => current ? {
      ...current,
      retention: { ...current.retention, [key]: value },
    } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateBusinessCalendar(update: Partial<OrganizationSettings["businessCalendar"]>) {
    setSettings((current) => current ? {
      ...current,
      businessCalendar: { ...current.businessCalendar, ...update },
    } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateBusinessDay(day: Weekday, update: Partial<BusinessCalendarDay>) {
    setSettings((current) => current ? {
      ...current,
      businessCalendar: {
        ...current.businessCalendar,
        weeklyHours: {
          ...current.businessCalendar.weeklyHours,
          [day]: { ...current.businessCalendar.weeklyHours[day], ...update },
        },
      },
    } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateSla(update: Partial<OrganizationSettings["sla"]>) {
    setSettings((current) => current ? { ...current, sla: { ...current.sla, ...update } } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateAccountAccess(update: Partial<OrganizationSettings["accountAccess"]>) {
    setSettings((current) => current ? { ...current, accountAccess: { ...current.accountAccess, ...update } } : current);
    setSaveMessage("");
    setPendingImpact(null);
  }

  function updateMfaRoles(role: string, checked: boolean) {
    setSettings((current) => {
      if (!current) return current;
      const requiredRoles = checked
        ? [...new Set([...current.mfa.requiredRoles, role])]
        : current.mfa.requiredRoles.filter((candidate) => candidate !== role);
      return { ...current, mfa: { requiredRoles } };
    });
    setSaveMessage("");
    setPendingImpact(null);
  }

  function addClosure() {
    updateBusinessCalendar({
      closures: [...(settings?.businessCalendar.closures ?? []), {
        date: new Date().toISOString().slice(0, 10),
        label: "Office closed",
        repeatsAnnually: false,
      }],
    });
  }

  function updateClosure(index: number, update: Partial<OrganizationSettings["businessCalendar"]["closures"][number]>) {
    const closures = settings?.businessCalendar.closures.map((closure, closureIndex) => closureIndex === index ? { ...closure, ...update } : closure) ?? [];
    updateBusinessCalendar({ closures });
  }

  function removeClosure(index: number) {
    updateBusinessCalendar({ closures: settings?.businessCalendar.closures.filter((_, closureIndex) => closureIndex !== index) ?? [] });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setIsSaving(true);
    setError("");
    setSaveMessage("");
    try {
      const response = await fetch("/api/admin/settings/impact", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (!response.ok) throw new Error(await responseMessage(response, "The settings change could not be checked."));
      const impact = await response.json() as SettingsImpactResponse;
      if (impact.affectedTicketCount > 0 || Object.values(impact.retention).some((count) => count > 0)) {
        setPendingImpact(impact);
      } else {
        await persistSettings(settings, false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The settings change could not be checked.");
    } finally {
      setIsSaving(false);
    }
  }

  async function confirmSettingsChange() {
    if (!settings || !pendingImpact) return;
    setIsSaving(true);
    setError("");
    try {
      await persistSettings(settings, Object.values(pendingImpact.retention).some((count) => count > 0));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Organization settings could not be saved.");
    } finally {
      setIsSaving(false);
    }
  }

  async function persistSettings(nextSettings: OrganizationSettings, confirmRetentionPurge: boolean) {
    const response = await fetch("/api/admin/settings", {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...nextSettings, confirmRetentionPurge }),
    });
    if (!response.ok) throw new Error(await responseMessage(response, "Organization settings could not be saved."));
    const result = await response.json() as SettingsResponse;
    setSettings(result.settings);
    setSmtpConfigured(result.smtpConfigured);
    setMfaConfigured(result.mfaConfigured);
    setAvailableMfaRoles(result.availableMfaRoles);
    setSavedMfaRoles(result.settings.mfa.requiredRoles);
    setPendingImpact(null);
    setSaveMessage("Organization settings saved.");
  }

  return (
    <div className="admin-settings-page">
      <div className="page-heading-row settings-page-heading">
        <div>
          <span className="settings-eyebrow">ORGANIZATION</span>
          <h1>Settings</h1>
          <p className="page-description">{canManageSettings ? "Manage account access, notifications, schedules, service targets, and data retention." : "Manage your organization’s name, logo, and appearance."}</p>
        </div>
      </div>

      <input className="settings-search" type="search" aria-label="Find a setting" placeholder="Find a setting…" value={settingQuery} onChange={event => setSettingQuery(event.target.value)} />
      <nav className="settings-section-tabs" aria-label="Settings sections" onClick={expandSettingsLink}>
        {matches.map(([key, label]) => <a key={key} href={`#settings-${key}`}>{label}</a>)}
        {!matches.length && <span role="status">No matching sections</span>}
      </nav>

      {canManageBranding && <AdminBrandingCard onBrandingUpdated={onBrandingUpdated} />}

      {canManageSettings && isLoading && <div className="panel settings-loading" role="status">Loading organization settings…</div>}
      {canManageSettings && !isLoading && error && !settings && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
      {canManageSettings && !isLoading && settings && (
        <form id="organization-settings-form" onSubmit={(event) => void save(event)} className="admin-settings-form">
          <details id="settings-email" className="panel settings-card settings-collapsible-card" aria-labelledby="email-settings-title">
            <summary className="panel-heading settings-card-heading settings-collapsible-heading">
              <div className="settings-heading-icon settings-heading-icon-blue"><Mail size={16} strokeWidth={1.7} /></div>
              <div className="settings-card-title">
                <h2 id="email-settings-title">Email notifications</h2>
                <p>Choose which ticket events send an email.</p>
              </div>
              <span className={"settings-status " + (smtpConfigured ? "settings-status-ready" : "settings-status-off")}>
                <i />{smtpConfigured ? "SMTP configured" : "SMTP not configured"}
              </span>
            </summary>
            <div className="settings-collapsible-content">

            {!smtpConfigured && <div className="settings-callout">
              <Server size={15} strokeWidth={1.7} />
              <span>Add SMTP host and sender details to the server’s <code>.env</code> file, then restart HelpDesk to enable email delivery.</span>
            </div>}

            <label className="form-field settings-address-field">
              <span><Globe2 size={13} /> Application address</span>
              <input type="url" required maxLength={500} value={settings.appBaseUrl} onChange={(event) => {
                setSettings((current) => current ? { ...current, appBaseUrl: event.target.value } : current);
                setSaveMessage("");
                setPendingImpact(null);
              }} placeholder="https://helpdesk.example.org" />
              <small>Used for links in ticket emails. This may be a local address or your public domain.</small>
            </label>

            <div className="settings-event-list">
              {notificationFields.map((field) => (
                <label className="settings-event-row" key={field.key}>
                  <span className="settings-event-copy"><strong>{field.title}</strong><small>{field.description}</small></span>
                  <input
                    className="settings-checkbox"
                    type="checkbox"
                    checked={settings.notificationRules[field.key]}
                    onChange={(event) => updateNotification(field.key, event.target.checked)}
                    aria-label={field.title}
                  />
                </label>
              ))}
            </div>

            <div className="settings-template-section">
              <div className="settings-template-heading"><div><h3>Email content</h3><p>Edit the plain-text subject and message for each notification.</p></div></div>
              <div className="settings-template-list">
                {emailTemplateGroups.map((group, index) => <details className="settings-template-item" key={group.name} open={index === 0}>
                  <summary><span><strong>{group.name}</strong><small>{group.description}</small></span><span className="settings-template-chevron" aria-hidden="true">⌄</span></summary>
                  <div className="settings-template-fields">
                    <label className="form-field"><span>Subject</span><input maxLength={180} required value={settings.emailTemplates[group.subjectKey]} onChange={(event) => updateEmailTemplate(group.subjectKey, event.target.value)} /></label>
                    <label className="form-field"><span>Message</span><textarea rows={6} maxLength={6000} required value={settings.emailTemplates[group.bodyKey]} onChange={(event) => updateEmailTemplate(group.bodyKey, event.target.value)} /></label>
                    <div className="settings-template-placeholders"><strong>Available values</strong><div>{group.placeholders.map((placeholder) => <code key={placeholder}>{`{{${placeholder}}}`}</code>)}</div></div>
                  </div>
                </details>)}
              </div>
              <p className="settings-template-note">Templates use plain text. SMTP host, sender, and authentication details remain in the server’s <code>.env</code> file.</p>
            </div>

            </div>
          </details>

          <details id="settings-account" className="panel settings-card settings-collapsible-card" aria-labelledby="account-access-title">
            <summary className="panel-heading settings-card-heading settings-collapsible-heading">
              <div className="settings-heading-icon settings-heading-icon-blue"><ShieldCheck size={16} strokeWidth={1.7} /></div>
              <div className="settings-card-title">
                <h2 id="account-access-title">Account access</h2>
                <p>Choose how requesters can get an account.</p>
              </div>
            </summary>
            <div className="settings-collapsible-content">
            <div className="settings-business-mode-grid settings-account-access-grid">
              <label className="form-field">
                <span>Sign-up policy</span>
                <select value={settings.accountAccess.signupMode} onChange={(event) => updateAccountAccess({ signupMode: event.target.value as OrganizationSettings["accountAccess"]["signupMode"] })}>
                  <option value="invite_only">Invite only</option>
                  <option value="email_domain_allowlist">Approved email domains</option>
                </select>
                <small>Invite only is the default. Admins can create requester accounts from People &amp; roles.</small>
              </label>
              {settings.accountAccess.signupMode === "email_domain_allowlist" && <label className="form-field">
                <span>Approved email domains</span>
                <textarea
                  rows={4}
                  maxLength={12_800}
                  required
                  value={settings.accountAccess.allowedEmailDomains.join("\n")}
                  onChange={(event) => updateAccountAccess({
                    allowedEmailDomains: event.target.value.split(/\r?\n/).map((domain) => domain.trim()).filter(Boolean),
                  })}
                  placeholder={"example.org\ncompany.com"}
                />
                <small>Enter one exact domain per line. Subdomains need their own entry.</small>
              </label>}
            </div>
            <div className="settings-callout settings-account-access-note">
              <ShieldCheck size={15} strokeWidth={1.7} />
              <span>Self-registered accounts receive Requester access. Create agent, admin, or custom-role accounts from People &amp; roles.</span>
            </div>

            </div>
          </details>

          <details id="settings-mfa" className="panel settings-card settings-collapsible-card" aria-labelledby="mfa-settings-title">
            <summary className="panel-heading settings-card-heading settings-collapsible-heading">
              <div className="settings-heading-icon settings-heading-icon-blue"><ShieldCheck size={16} strokeWidth={1.7} /></div>
              <div className="settings-card-title">
                <h2 id="mfa-settings-title">Authenticator security</h2>
                <p>Require an authenticator app for selected roles.</p>
              </div>
              <span className={"settings-status " + (mfaConfigured ? "settings-status-ready" : "settings-status-off")}>
                <i />{mfaConfigured ? "Available" : "Not configured"}
              </span>
            </summary>
            <div className="settings-collapsible-content">

            {!mfaConfigured && <div className="settings-callout">
              <Server size={15} strokeWidth={1.7} />
              <span>Set a persistent random <code>TOTP_ENCRYPTION_KEY</code> in the server’s <code>.env</code> file, then restart HelpDesk to enable authenticator security.</span>
            </div>}

            <div className="settings-event-list settings-mfa-role-list">
              {availableMfaRoles.map((role) => (
                <label className="settings-event-row" key={role.key}>
                  <span className="settings-event-copy"><strong>{role.name}</strong><small>Users with this role must enroll an authenticator before opening their workspace.</small></span>
                  <input
                    className="settings-checkbox"
                    type="checkbox"
                    checked={settings.mfa.requiredRoles.includes(role.key)}
                    disabled={!mfaConfigured}
                    onChange={(event) => updateMfaRoles(role.key, event.target.checked)}
                    aria-label={`Require authenticator for ${role.name}`}
                  />
                </label>
              ))}
              {!availableMfaRoles.length && <p className="settings-template-note">No organization roles are available.</p>}
            </div>

            {settings.mfa.requiredRoles.length > 0 && <div className="settings-callout settings-mfa-policy-note">
              <ShieldCheck size={15} strokeWidth={1.7} />
              <span>Saving a changed role policy applies it immediately. Existing users in selected roles must enroll at their next request before they can use the app.</span>
            </div>}
            {JSON.stringify(settings.mfa.requiredRoles) !== JSON.stringify(savedMfaRoles) && <p className="settings-template-note">The authenticator policy has unsaved changes.</p>}

            </div>
          </details>

          {pendingImpact && <section className="settings-impact settings-retention-impact" role="alert" aria-labelledby="settings-impact-title">
            <div className="settings-impact-copy">
              <strong id="settings-impact-title">Review changes to existing records</strong>
              {pendingImpact.affectedTicketCount > 0 && <p>The new close periods will be recalculated from the original resolution or cancellation time for {pendingImpact.affectedTicketCount} existing ticket{pendingImpact.affectedTicketCount === 1 ? "" : "s"}. Tickets whose new deadline has passed may close during the next check.</p>}
              {Object.values(pendingImpact.retention).some((count) => count > 0) && <>
                <p>These existing records are past the retention period you selected and are estimated to be permanently removed during the next retention check:</p>
                <ul>{retentionFields.map((field) => pendingImpact.retention[field.countKey] > 0 && <li key={field.key}>{field.formatCount(pendingImpact.retention[field.countKey])}</li>)}</ul>
                <p>Ticket information removal preserves any attachment files until their own retention period expires.</p>
              </>}
            </div>
            <div className="settings-impact-actions">
              <button type="button" className="quiet-button" onClick={() => setPendingImpact(null)} disabled={isSaving}>Keep current settings</button>
              <button type="button" className="primary-button" onClick={() => void confirmSettingsChange()} disabled={isSaving}>{isSaving ? "Saving…" : Object.values(pendingImpact.retention).some((count) => count > 0) ? "Save and apply retention" : "Apply new periods"}</button>
            </div>
          </section>}

          <details id="settings-closure" className="panel settings-card settings-collapsible-card" aria-labelledby="close-settings-title">
            <summary className="panel-heading settings-card-heading settings-collapsible-heading">
              <div className="settings-heading-icon settings-heading-icon-blue"><Clock3 size={16} strokeWidth={1.7} /></div>
              <div className="settings-card-title">
                <h2 id="close-settings-title">Ticket closure</h2>
                <p>Resolved and Cancelled tickets have separate close periods.</p>
              </div>
            </summary>
            <div className="settings-collapsible-content">
            <div className="settings-close-grid">
              <label className="form-field settings-hours-field">
                <span>Close after resolution</span>
                <div className="settings-hours-control"><input type="number" min={1} max={8760} required value={settings.autoClose.resolvedHours} onChange={(event) => updateAutoClose("resolvedHours", event.target.valueAsNumber)} /><span>hours</span></div>
                <small>Default: 24 hours. Requesters can reopen before this period ends.</small>
              </label>
              <label className="form-field settings-hours-field">
                <span>Close after cancellation</span>
                <div className="settings-hours-control"><input type="number" min={1} max={8760} required value={settings.autoClose.cancelledHours} onChange={(event) => updateAutoClose("cancelledHours", event.target.valueAsNumber)} /><span>hours</span></div>
                <small>Default: 24 hours. Agents and admins can reopen after closure.</small>
              </label>
            </div>
            <label className="settings-event-row settings-sla-toggle">
              <span className="settings-event-copy"><strong>Ask requesters to rate closed tickets</strong><small>Include a private 1–5 rating link in the close email. Only admins and assigned agents can view submitted feedback.</small></span>
              <input className="settings-checkbox" type="checkbox" checked={settings.satisfaction.enabled} onChange={(event) => {
                setSettings((current) => current ? { ...current, satisfaction: { enabled: event.target.checked } } : current);
                setSaveMessage("");
                setPendingImpact(null);
              }} aria-label="Enable satisfaction feedback" />
            </label>

            </div>
          </details>

          <details id="settings-targets" className="panel settings-card settings-collapsible-card" aria-labelledby="sla-settings-title">
            <summary className="panel-heading settings-card-heading settings-collapsible-heading">
              <div className="settings-heading-icon settings-heading-icon-blue"><Target size={16} strokeWidth={1.7} /></div>
              <div className="settings-card-title">
                <h2 id="sla-settings-title">Service targets</h2>
                <p>Track response and resolution targets for agents and admins.</p>
              </div>
            </summary>
            <div className="settings-collapsible-content">
            <label className="settings-event-row settings-sla-toggle">
              <span className="settings-event-copy"><strong>Enable service targets</strong><small>Show at-risk and overdue work on staff dashboards.</small></span>
              <input className="settings-checkbox" type="checkbox" checked={settings.sla.enabled} onChange={(event) => updateSla({ enabled: event.target.checked })} aria-label="Enable service targets" />
            </label>
            <div className="settings-target-grid">
              <label className="form-field settings-hours-field">
                <span>First response</span>
                <div className="settings-hours-control"><input type="number" min={0.25} max={8760} step={0.25} required value={settings.sla.responseMinutes / 60} onChange={(event) => updateSla({ responseMinutes: Math.round(event.target.valueAsNumber * 60) })} /><span>hours</span></div>
                <small>Time for the first public agent reply.</small>
              </label>
              <label className="form-field settings-hours-field">
                <span>Resolution</span>
                <div className="settings-hours-control"><input type="number" min={0.25} max={8760} step={0.25} required value={settings.sla.resolutionMinutes / 60} onChange={(event) => updateSla({ resolutionMinutes: Math.round(event.target.valueAsNumber * 60) })} /><span>hours</span></div>
                <small>Time until the ticket is resolved.</small>
              </label>
              <label className="form-field settings-hours-field">
                <span>Warn before target</span>
                <div className="settings-hours-control"><input type="number" min={0.25} max={24} step={0.25} required value={settings.sla.warningMinutes / 60} onChange={(event) => updateSla({ warningMinutes: Math.round(event.target.valueAsNumber * 60) })} /><span>hours</span></div>
                <small>Mark a target as at risk when this much work time remains.</small>
              </label>
            </div>
            <label className="settings-event-row settings-sla-toggle">
              <span className="settings-event-copy"><strong>Pause while waiting on requester</strong><small>Exclude time in Waiting on requester from both targets.</small></span>
              <input className="settings-checkbox" type="checkbox" checked={settings.sla.pauseWhileWaiting} onChange={(event) => updateSla({ pauseWhileWaiting: event.target.checked })} aria-label="Pause service targets while waiting on requester" />
            </label>
            <div className="settings-event-list settings-sla-alert-options">
              <label className="settings-event-row">
                <span className="settings-event-copy"><strong>Email when a target is approaching</strong><small>Send one warning when a response or resolution target enters the warning window.</small></span>
                <input className="settings-checkbox" type="checkbox" disabled={!settings.sla.enabled} checked={settings.sla.notifyAtRisk} onChange={(event) => updateSla({ notifyAtRisk: event.target.checked })} aria-label="Email staff when a service target is approaching" />
              </label>
              <label className="settings-event-row">
                <span className="settings-event-copy"><strong>Email when a target is missed</strong><small>Send one alert after a response or resolution target is breached.</small></span>
                <input className="settings-checkbox" type="checkbox" disabled={!settings.sla.enabled} checked={settings.sla.notifyBreached} onChange={(event) => updateSla({ notifyBreached: event.target.checked })} aria-label="Email staff when a service target is missed" />
              </label>
            </div>
            <p className="settings-retention-note">Targets use the business schedule below and are disabled by default. Email alerts go to admins and assigned agents; unassigned tickets alert agents on the routed team. SMTP must be configured to deliver them.</p>

            </div>
          </details>

          <details id="settings-schedule" className="panel settings-card settings-collapsible-card" aria-labelledby="business-schedule-title">
            <summary className="panel-heading settings-card-heading settings-collapsible-heading">
              <div className="settings-heading-icon settings-heading-icon-blue"><CalendarDays size={16} strokeWidth={1.7} /></div>
              <div className="settings-card-title">
                <h2 id="business-schedule-title">Business schedule</h2>
                <p>Set the work hours used by service targets.</p>
              </div>
            </summary>
            <div className="settings-collapsible-content">
            <div className="settings-business-mode-grid">
              <label className="form-field">
                <span>Coverage mode</span>
                <select value={settings.businessCalendar.mode} onChange={(event) => updateBusinessCalendar({ mode: event.target.value as OrganizationSettings["businessCalendar"]["mode"] })}>
                  <option value="business_hours">Business hours</option>
                  <option value="continuous">Continuous, 24/7</option>
                </select>
              </label>
              <label className="form-field">
                <span>Time zone</span>
                <select className="settings-timezone-input" value={settings.businessCalendar.timeZone} onChange={(event) => updateBusinessCalendar({ timeZone: event.target.value })}>
                  {!timeZoneOptions.includes(settings.businessCalendar.timeZone) && <option value={settings.businessCalendar.timeZone}>{settings.businessCalendar.timeZone}</option>}
                  {timeZoneOptions.map((timeZone) => <option key={timeZone} value={timeZone}>{timeZone.replaceAll("_", " ")}</option>)}
                </select>
                <small>Choose the local time zone used for schedules and service targets.</small>
              </label>
            </div>
            {settings.businessCalendar.mode === "business_hours" ? <>
              <div className="settings-weekly-hours" aria-label="Weekly business hours">
                {businessDays.map(({ key, label }) => {
                  const hours = settings.businessCalendar.weeklyHours[key];
                  return <div className="settings-weekday-row" key={key}>
                    <label className="settings-weekday-toggle"><input type="checkbox" checked={hours.enabled} onChange={(event) => updateBusinessDay(key, { enabled: event.target.checked })} /><span>{label}</span></label>
                    {hours.enabled ? <div className="settings-time-range"><input type="time" aria-label={`${label} opens at`} value={hours.opensAt} onChange={(event) => updateBusinessDay(key, { opensAt: event.target.value })} /><span>to</span><input type="time" aria-label={`${label} closes at`} value={hours.closesAt} onChange={(event) => updateBusinessDay(key, { closesAt: event.target.value })} /></div> : <span className="settings-day-closed">Closed</span>}
                  </div>;
                })}
              </div>
              <div className="settings-closure-section">
                <div className="settings-closure-heading"><div><strong>Holidays and closures</strong><small>Mark full days when your team is unavailable.</small></div><button type="button" className="quiet-button" onClick={addClosure} disabled={(settings.businessCalendar.closures.length ?? 0) >= 250}><Plus size={13} /> Add date</button></div>
                {settings.businessCalendar.closures.length === 0 ? <p className="settings-closures-empty">No holidays or closures added.</p> : <div className="settings-closure-list">
                  {settings.businessCalendar.closures.map((closure, index) => <div className="settings-closure-row" key={`${closure.date}-${index}`}>
                    <input type="date" aria-label={`Closure date ${index + 1}`} value={closure.date} onChange={(event) => updateClosure(index, { date: event.target.value })} />
                    <input type="text" aria-label={`Closure name ${index + 1}`} value={closure.label} maxLength={80} onChange={(event) => updateClosure(index, { label: event.target.value })} />
                    <label className="settings-annual-toggle"><input type="checkbox" checked={closure.repeatsAnnually} onChange={(event) => updateClosure(index, { repeatsAnnually: event.target.checked })} /><span>Repeats yearly</span></label>
                    <button type="button" className="icon-button settings-remove-closure" aria-label={`Remove ${closure.label || "closure"}`} onClick={() => removeClosure(index)}><X size={15} /></button>
                  </div>)}
                </div>}
              </div>
            </> : <div className="settings-callout settings-continuous-note"><Clock3 size={15} /><span>Service targets count continuously, including nights and weekends. Waiting periods pause them only when that option is enabled.</span></div>}

            </div>
          </details>

          <details id="settings-retention" className="panel settings-card settings-collapsible-card" aria-labelledby="retention-settings-title">
            <summary className="panel-heading settings-card-heading settings-collapsible-heading">
              <div className="settings-heading-icon settings-heading-icon-blue"><Trash2 size={16} strokeWidth={1.7} /></div>
              <div className="settings-card-title">
                <h2 id="retention-settings-title">Data retention</h2>
                <p>Choose how long closed ticket data and files stay on this server.</p>
              </div>
            </summary>
            <div className="settings-collapsible-content">
            <div className="settings-retention-list">
              {retentionFields.map((field) => {
                const days = settings.retention[field.key];
                return <div className="settings-retention-row" key={field.key}>
                  <div className="settings-retention-copy"><strong>{field.title}</strong><small>{field.description}</small></div>
                  <div className="settings-retention-controls">
                    <select aria-label={`${field.title} retention`} value={days === null ? "forever" : "days"} onChange={(event) => updateRetention(field.key, event.target.value === "forever" ? null : days ?? 365)}>
                      <option value="forever">Keep forever</option>
                      <option value="days">Delete after</option>
                    </select>
                    {days !== null && <div className="settings-hours-control"><input aria-label={`${field.title} retention days`} type="number" min={1} max={36500} required value={days} onChange={(event) => updateRetention(field.key, event.target.valueAsNumber)} /><span>days</span></div>}
                  </div>
                </div>;
              })}
            </div>
            <p className="settings-retention-note">All retention options default to keeping records forever. Expired records are removed in small batches by the server.</p>

            </div>
          </details>

          {error && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
          {saveMessage && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{saveMessage}</div>}
        </form>
      )}

      {canManageSettings && !isLoading && settings && <TeamsNotificationsCard />}

      {canManageSettings && <AdminOrganizationSavedViewsSettings organizationSavedViews={organizationSavedViews} onSavedViewsSaved={onSavedViewsSaved} />}
      {canManageSettings && <UpdatesCard />}
      {canManageSettings && <OperationsCard />}
      {canManageSettings && <InboundMailboxCard />}
      {canManageSettings && <NotificationDeliveriesCard />}
      {canManageSettings && settings && <div className="settings-save-row">
        <span><ShieldCheck size={14} /> Changes apply across the organization.</span>
        <button type="submit" form="organization-settings-form" className="primary-button" disabled={isSaving}>
          <Save size={14} />{isSaving ? "Saving…" : "Save changes"}
        </button>
      </div>}
    </div>
  );
}

async function responseMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { message?: string | string[] };
    return Array.isArray(body.message) ? body.message.join(" ") : body.message || fallback;
  } catch {
    return fallback;
  }
}
