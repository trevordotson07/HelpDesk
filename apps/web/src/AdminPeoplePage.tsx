import { DirectorySyncCard } from "./DirectorySyncCard.js";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, Check, Copy, KeyRound, Mail, Plus, Search, ShieldCheck, UserPlus, Users, X } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";
import { AdminSummaryTiles } from "./AdminSummaryTiles.js";

type RoleOption = { key: string; name: string; description: string; permissions: string[]; isSystem: boolean; assignable: boolean };
type ManagedAccount = {
  id: string;
  displayName: string;
  email: string;
  roles: string[];
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
};
type AccountInvitation = { id: string; email: string; displayName: string; roles: string[]; createdAt: string; expiresAt: string };
type PeopleResponse = { users: ManagedAccount[]; roleOptions: RoleOption[]; invitations?: AccountInvitation[]; smtpConfigured?: boolean };

function responseMessage(value: unknown, fallback: string): string {
  if (value && typeof value === "object" && "message" in value) {
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message) && message.every((item) => typeof item === "string")) return message.join(" ");
  }
  return fallback;
}

function initials(name: string): string {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function formatLastLogin(value: string | null): string {
  if (!value) return "Never signed in";
  const date = new Date(value);
  return `Last seen ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date)}`;
}

export function AdminPeoplePage() {
  const [data, setData] = useState<PeopleResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [expandedUserIds, setExpandedUserIds] = useState<string[]>([]);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [newRoles, setNewRoles] = useState<string[]>(["requester"]);
  const [deliveryMethod, setDeliveryMethod] = useState<"temporary_password" | "email_invitation">("temporary_password");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [temporaryCredential, setTemporaryCredential] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokingInvitationId, setRevokingInvitationId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadPeople().then((result) => { if (active) setData(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "People could not be loaded."); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, []);

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return data?.users ?? [];
    return (data?.users ?? []).filter((user) => `${user.displayName} ${user.email} ${user.roles.join(" ")}`.toLowerCase().includes(query));
  }, [data, search]);

  const activeCount = data?.users.filter((user) => user.isActive).length ?? 0;
  const agentCount = data?.users.filter((user) => user.isActive && user.roles.includes("agent")).length ?? 0;
  const adminCount = data?.users.filter((user) => user.isActive && user.roles.includes("admin")).length ?? 0;

  function toggleRole(role: string) {
    setNewRoles((current) => current.includes(role) ? current.filter((item) => item !== role) : [...current, role]);
  }

  function toggleUserAccess(userId: string) {
    setExpandedUserIds((current) => current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]);
  }

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setTemporaryCredential(null);
    setIsCreating(true);
    try {
      const sendInvitation = deliveryMethod === "email_invitation";
      const response = await fetch(sendInvitation ? "/api/admin/people/invitations" : "/api/admin/people", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName, email, roles: newRoles }),
      });
      const payload = await response.json().catch(() => null) as { account?: ManagedAccount; temporaryPassword?: string; invitation?: AccountInvitation; message?: unknown } | null;
      if (sendInvitation) {
        if (!response.ok || !payload?.invitation) throw new Error(responseMessage(payload, "Invitation could not be sent."));
        setMessage(`Invitation sent to ${payload.invitation.email}. It expires in seven days.`);
      } else {
        if (!response.ok || !payload?.account || !payload.temporaryPassword) {
          throw new Error(responseMessage(payload, "Account could not be created."));
        }
        setTemporaryCredential({ email: payload.account.email, password: payload.temporaryPassword });
        setMessage(`${payload.account.displayName} can now sign in.`);
      }
      setDisplayName("");
      setEmail("");
      setNewRoles(["requester"]);
      setDeliveryMethod("temporary_password");
      setShowCreateForm(false);
      setData(await loadPeople());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Account could not be created.");
    } finally {
      setIsCreating(false);
    }
  }

  async function updateAccount(event: FormEvent<HTMLFormElement>, user: ManagedAccount) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const roles = (data?.roleOptions ?? []).filter((role) => role.assignable
      ? form.get(`role-${user.id}-${role.key}`) === "on"
      : user.roles.includes(role.key)).map((role) => role.key);
    const isActive = form.get(`active-${user.id}`) === "on";
    setError("");
    setMessage("");
    setSavingId(user.id);
    try {
      const response = await fetch(`/api/admin/people/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: user.displayName, email: user.email, roles, isActive }),
      });
      const payload = await response.json().catch(() => null) as { account?: ManagedAccount; message?: unknown } | null;
      if (!response.ok || !payload?.account) throw new Error(responseMessage(payload, "Account changes could not be saved."));
      setData(await loadPeople());
      setMessage(`Access updated for ${user.displayName}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Account changes could not be saved.");
    } finally {
      setSavingId(null);
    }
  }

  async function copyTemporaryPassword() {
    if (!temporaryCredential) return;
    try {
      await navigator.clipboard.writeText(temporaryCredential.password);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Copy is unavailable in this browser. Select the password and copy it manually.");
    }
  }

  async function revokeInvitation(invitation: AccountInvitation) {
    setError("");
    setMessage("");
    setRevokingInvitationId(invitation.id);
    try {
      const response = await fetch(`/api/admin/people/invitations/${encodeURIComponent(invitation.id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(responseMessage(payload, "Invitation could not be cancelled."));
      setData(await loadPeople());
      setMessage(`Invitation for ${invitation.displayName} was cancelled.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Invitation could not be cancelled.");
    } finally {
      setRevokingInvitationId(null);
    }
  }

  if (isLoading) return <div className="admin-people-page"><div className="panel people-loading" role="status">Loading people and roles…</div></div>;

  return <div className="admin-people-page">
    <DirectorySyncCard onSynced={() => { void loadPeople().then(setData); }} />
    <div className="page-heading-row settings-page-heading">
      <div><span className="settings-eyebrow">ORGANIZATION</span><h1>People &amp; roles</h1><p className="page-description">Manage who can sign in and which workspaces they can use.</p></div>
      <button type="button" className="primary-button people-add-button" onClick={() => { setShowCreateForm(true); setError(""); setMessage(""); }}><UserPlus size={15} />Add person</button>
    </div>

    {error && !showCreateForm && <div className="settings-alert settings-alert-error" role="alert"><AlertCircle size={14} />{error}</div>}
    {message && !temporaryCredential && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{message}</div>}

    {temporaryCredential && <section className="people-credential-callout" aria-labelledby="temporary-password-title">
      <div className="people-credential-icon"><KeyRound size={16} /></div>
      <div className="people-credential-copy"><strong id="temporary-password-title">Temporary password for {temporaryCredential.email}</strong><p>Share it with this person. HelpDesk will require a new password before they can use the app. This password is shown once.</p>
        <label className="people-password-display"><span className="sr-only">Temporary password</span><input readOnly value={temporaryCredential.password} onFocus={(event) => event.currentTarget.select()} /></label>
      </div>
      <div className="people-credential-actions"><button type="button" className="quiet-button" onClick={() => void copyTemporaryPassword()}><Copy size={14} />{copied ? "Copied" : "Copy password"}</button><button type="button" className="people-dismiss-credential" onClick={() => setTemporaryCredential(null)} aria-label="Dismiss temporary password">×</button></div>
    </section>}

    {showCreateForm && <AdminCreateModal title="Add a person" description="Create access with a temporary password or invite them by email." onClose={() => setShowCreateForm(false)} busy={isCreating}>
      <form className="admin-create-form people-create-card" onSubmit={(event) => void createAccount(event)}>
      {error && <div className="settings-alert settings-alert-error" role="alert"><AlertCircle size={14} />{error}</div>}
      <div className="people-create-grid">
        <label className="form-field"><span>Full name <b>*</b></span><input autoFocus required maxLength={100} autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="e.g. Jordan Lee" /></label>
        <label className="form-field"><span>Work email <b>*</b></span><input required maxLength={254} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="jordan@example.com" /></label>
      </div>
      <fieldset className="people-role-fieldset"><legend>Workspace roles</legend><p>People can have more than one role. Team access follows each role’s permissions.</p>
        <div className="people-role-options">{(data?.roleOptions ?? []).filter((role) => role.assignable).map((role) => <label className="people-role-option" key={role.key}><input type="checkbox" checked={newRoles.includes(role.key)} onChange={() => toggleRole(role.key)} /><span><strong>{role.name}</strong><small>{role.description || roleDescription(role.key)}</small></span></label>)}</div>
      </fieldset>
      <label className="form-field people-delivery-field"><span>Account setup</span><select value={deliveryMethod} onChange={(event) => setDeliveryMethod(event.target.value as "temporary_password" | "email_invitation")}>
        <option value="temporary_password">Temporary password · share it manually</option>
        <option value="email_invitation" disabled={!data?.smtpConfigured}>Email invitation{data?.smtpConfigured ? "" : " · configure SMTP first"}</option>
      </select></label>
      <div className="people-create-footer"><span><ShieldCheck size={14} />{deliveryMethod === "email_invitation" ? "The invitation link expires after seven days." : "A generated password must be changed at first sign-in."}</span><button className="primary-button" type="submit" disabled={isCreating || newRoles.length === 0}><Plus size={14} />{isCreating ? "Working…" : deliveryMethod === "email_invitation" ? "Send invitation" : "Create account"}</button></div>
      </form>
    </AdminCreateModal>}

    <AdminSummaryTiles label="Account summary" metrics={[
      { label: "Active people", value: activeCount, icon: <Users size={15} /> },
      { label: "Agents", value: agentCount, icon: <ShieldCheck size={15} />, tone: "blue" },
      { label: "Admins", value: adminCount, icon: <ShieldCheck size={15} />, tone: "violet" },
    ]} />

    {(data?.invitations?.length ?? 0) > 0 && <section className="panel people-directory" aria-labelledby="people-invitations-title">
      <div className="panel-heading people-directory-heading"><div><h2 id="people-invitations-title">Pending invitations</h2><p>{data?.invitations?.length ?? 0} invitation{data?.invitations?.length === 1 ? "" : "s"} · each link expires after seven days</p></div></div>
      <div className="people-invitation-list">
        {(data?.invitations ?? []).map((invitation) => <article className="people-invitation-row" key={invitation.id}>
          <div className="people-invitation-main"><span className="people-section-icon"><Mail size={14} /></span><div><strong>{invitation.displayName}</strong><span>{invitation.email}</span></div></div>
          <div className="people-account-roles">{invitation.roles.map((role) => <span className={`people-role-pill people-role-${role}`} key={role}>{roleLabel(role)}</span>)}</div>
          <small className="people-invitation-expiry">Expires {new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(invitation.expiresAt))}</small>
          <button type="button" className="quiet-button people-revoke-invitation" onClick={() => void revokeInvitation(invitation)} disabled={revokingInvitationId === invitation.id} aria-label={`Cancel invitation for ${invitation.email}`}><X size={12} />{revokingInvitationId === invitation.id ? "Cancelling…" : "Cancel"}</button>
        </article>)}
      </div>
    </section>}

    <section className="panel people-directory" aria-labelledby="people-directory-title">
      <div className="panel-heading people-directory-heading"><div><h2 id="people-directory-title">Organization people</h2><p>{data?.users.length ?? 0} account{data?.users.length === 1 ? "" : "s"} · edit roles or pause access</p></div><label className="people-search"><Search size={14} /><span className="sr-only">Search people</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search people" /></label></div>
      <div className="people-list">
        {filteredUsers.map((user, index) => <article className="people-account" key={user.id}>
          <div className="people-account-main"><span className={`user-avatar people-avatar avatar-${["lavender", "mint", "sky"][index % 3]}`}>{initials(user.displayName)}</span><div className="people-account-copy"><strong>{user.displayName}</strong><span className="people-account-email">{user.email}</span><small>{formatLastLogin(user.lastLoginAt)}</small></div></div>
          <div className="people-account-roles">{user.roles.map((role) => <span className={`people-role-pill people-role-${role}`} key={role}>{roleLabel(role)}</span>)}{user.roles.length === 0 && <span className="people-role-pill">No role</span>}</div>
          <div className="people-account-state"><span className={`settings-status ${user.isActive ? "settings-status-ready" : "settings-status-off"}`}><i />{user.isActive ? "Active" : "Paused"}</span>{user.mustChangePassword && <small>Needs password change</small>}</div>
          <button type="button" className="people-edit-trigger" aria-expanded={expandedUserIds.includes(user.id)} aria-controls={`people-access-${user.id}`} onClick={() => toggleUserAccess(user.id)}>Edit access</button>
          <div className="people-edit-panel" id={`people-access-${user.id}`} hidden={!expandedUserIds.includes(user.id)}><form onSubmit={(event) => void updateAccount(event, user)}>
            <fieldset className="people-role-fieldset"><legend>Workspace roles</legend><div className="people-edit-role-options">{(data?.roleOptions ?? []).map((role) => <label className="people-edit-role" key={role.key}><input type="checkbox" name={`role-${user.id}-${role.key}`} defaultChecked={user.roles.includes(role.key)} disabled={!role.assignable} /><span>{role.name}{!role.assignable && <small>Role manager permission required</small>}</span></label>)}</div></fieldset>
            <label className="people-active-toggle"><input type="checkbox" name={`active-${user.id}`} defaultChecked={user.isActive} /><span><strong>Account active</strong><small>Paused accounts cannot sign in.</small></span></label>
            <div className="people-edit-footer"><span>{user.lastLoginAt ? `Joined ${new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" }).format(new Date(user.createdAt))}` : "Has not signed in yet"}</span><button className="quiet-button" type="submit" disabled={savingId === user.id}>{savingId === user.id ? "Saving…" : "Save access"}</button></div>
          </form></div>
        </article>)}
        {filteredUsers.length === 0 && <div className="people-empty-state">{search ? "No accounts match that search." : "No accounts are available."}</div>}
      </div>
    </section>
  </div>;
}

function roleLabel(role: string): string {
  return role === "admin" ? "Admin" : role === "agent" ? "Agent" : role === "requester" ? "Requester" : role;
}

function roleDescription(role: string): string {
  return role === "admin" ? "Manage settings and all tickets." : role === "agent" ? "Work tickets in assigned teams." : "Create and follow your own requests.";
}

async function loadPeople(): Promise<PeopleResponse> {
  const response = await fetch("/api/admin/people", { credentials: "same-origin" });
  const payload = await response.json().catch(() => null) as PeopleResponse & { message?: unknown } | null;
  if (!response.ok || !payload || !Array.isArray(payload.users) || !Array.isArray(payload.roleOptions)) {
    throw new Error(responseMessage(payload, "People could not be loaded."));
  }
  return payload;
}
