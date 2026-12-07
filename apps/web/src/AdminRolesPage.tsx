import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, Check, KeyRound, Plus, ShieldCheck, Users } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";
import { AdminSummaryTiles } from "./AdminSummaryTiles.js";

type PermissionOption = { key: string; group: string; label: string };
type ManagedRole = { key: string; name: string; description: string; permissions: string[]; isSystem: boolean; accountCount: number };
type RolesResponse = { roles: ManagedRole[]; permissionCatalog: PermissionOption[] };

function responseMessage(value: unknown, fallback: string): string {
  if (value && typeof value === "object" && "message" in value) {
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message) && message.every((item) => typeof item === "string")) return message.join(" ");
  }
  return fallback;
}

export function AdminRolesPage() {
  const [data, setData] = useState<RolesResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [expandedRoleKeys, setExpandedRoleKeys] = useState<string[]>([]);
  const [reloadCount, setReloadCount] = useState(0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [newPermissions, setNewPermissions] = useState<string[]>(["tickets.view_own"]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    loadRoles().then((result) => { if (active) setData(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Roles could not be loaded."); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [reloadCount]);

  const permissionGroups = useMemo(() => {
    const grouped = new Map<string, PermissionOption[]>();
    for (const permission of data?.permissionCatalog ?? []) {
      grouped.set(permission.group, [...(grouped.get(permission.group) ?? []), permission]);
    }
    return [...grouped.entries()];
  }, [data]);

  function toggleNewPermission(permission: string) {
    setNewPermissions((current) => current.includes(permission)
      ? current.filter((item) => item !== permission)
      : [...current, permission]);
  }

  function toggleRoleDetails(roleKey: string) {
    setExpandedRoleKeys((current) => current.includes(roleKey) ? current.filter((key) => key !== roleKey) : [...current, roleKey]);
  }

  async function createRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setIsCreating(true);
    try {
      const response = await fetch("/api/admin/roles", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, description, permissions: newPermissions }),
      });
      const payload = await response.json().catch(() => null) as { role?: ManagedRole; message?: unknown } | null;
      if (!response.ok || !payload?.role) throw new Error(responseMessage(payload, "Role could not be created."));
      setName("");
      setDescription("");
      setNewPermissions(["tickets.view_own"]);
      setShowCreateForm(false);
      setData(await loadRoles());
      setMessage(`${payload.role.name} is ready to assign.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Role could not be created.");
    } finally {
      setIsCreating(false);
    }
  }

  async function updateRole(event: FormEvent<HTMLFormElement>, role: ManagedRole) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const permissions = (data?.permissionCatalog ?? []).filter((item) => form.get(`permission-${role.key}-${item.key}`) === "on").map((item) => item.key);
    setError("");
    setMessage("");
    setSavingKey(role.key);
    try {
      const response = await fetch(`/api/admin/roles/${encodeURIComponent(role.key)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: form.get(`name-${role.key}`), description: form.get(`description-${role.key}`), permissions }),
      });
      const payload = await response.json().catch(() => null) as { role?: ManagedRole; message?: unknown } | null;
      if (!response.ok || !payload?.role) throw new Error(responseMessage(payload, "Role changes could not be saved."));
      setData(await loadRoles());
      setMessage(`${payload.role.name} was updated.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Role changes could not be saved.");
    } finally {
      setSavingKey(null);
    }
  }

  if (isLoading) return <div className="admin-people-page"><div className="panel people-loading" role="status">Loading roles and permissions…</div></div>;

  return <div className="admin-people-page admin-roles-page">
    <div className="page-heading-row settings-page-heading">
      <div><span className="settings-eyebrow">ORGANIZATION</span><h1>Roles &amp; permissions</h1><p className="page-description">Choose what people can view and do. Permissions are enforced by the API.</p></div>
      <button type="button" className="primary-button people-add-button" disabled={!data} onClick={() => { setShowCreateForm(true); setError(""); setMessage(""); }}><Plus size={15} />New custom role</button>
    </div>

    {error && !showCreateForm && <div className="settings-alert settings-alert-error" role="alert"><AlertCircle size={14} />{error}{!data && <button type="button" className="quiet-button role-retry-button" onClick={() => { setIsLoading(true); setReloadCount((count) => count + 1); }}>Try again</button>}</div>}
    {message && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{message}</div>}

    {showCreateForm && <AdminCreateModal title="Create a custom role" description="Give it at least one ticket visibility scope. Assign it with People & roles." onClose={() => setShowCreateForm(false)} size="wide" busy={isCreating}>
      <form className="admin-create-form people-create-card" onSubmit={(event) => void createRole(event)}>
      {error && <div className="settings-alert settings-alert-error" role="alert"><AlertCircle size={14} />{error}</div>}
      <div className="people-create-grid">
        <label className="form-field"><span>Role name <b>*</b></span><input autoFocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Equipment coordinator" /></label>
        <label className="form-field"><span>Description</span><input maxLength={240} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Briefly describe this role" /></label>
      </div>
      <PermissionSelector groups={permissionGroups} selected={newPermissions} onToggle={toggleNewPermission} />
      <div className="people-create-footer"><span><ShieldCheck size={14} /> Built-in roles stay read-only.</span><button className="primary-button" type="submit" disabled={!data || isCreating || newPermissions.length === 0}><Plus size={14} />{isCreating ? "Creating…" : "Create role"}</button></div>
      </form>
    </AdminCreateModal>}

    <AdminSummaryTiles label="Role summary" metrics={[
      { label: "Total roles", value: data?.roles.length ?? 0, icon: <Users size={15} /> },
      { label: "Standard roles", value: data?.roles.filter((role) => role.isSystem).length ?? 0, icon: <ShieldCheck size={15} />, tone: "blue" },
      { label: "Custom roles", value: data?.roles.filter((role) => !role.isSystem).length ?? 0, icon: <KeyRound size={15} />, tone: "violet" },
    ]} />

    <section className="panel people-directory" aria-labelledby="role-directory-title">
      <div className="panel-heading people-directory-heading"><div><h2 id="role-directory-title">Available roles</h2><p>{data?.roles.length ?? 0} role{data?.roles.length === 1 ? "" : "s"} · standard roles are protected</p></div></div>
      <div className="people-list">
        {(data?.roles ?? []).map((role) => <article className="people-account role-account" key={role.key}>
          <div className="people-account-main"><span className="people-section-icon"><ShieldCheck size={15} /></span><div className="people-account-copy"><strong>{role.name}</strong><span>{role.description || (role.isSystem ? "Built-in workspace role" : "Custom role")}</span><small>{role.accountCount} assigned account{role.accountCount === 1 ? "" : "s"}</small></div></div>
          <div className="people-account-roles"><span className={`people-role-pill ${role.isSystem ? "people-role-admin" : ""}`}>{role.isSystem ? "Standard" : "Custom"}</span></div>
          <div className="people-account-state">{role.isSystem ? <span className="settings-status settings-status-ready"><i />Protected</span> : <span className="settings-status"><i />Editable</span>}</div>
          <button type="button" className="people-edit-trigger" aria-expanded={expandedRoleKeys.includes(role.key)} aria-controls={`role-permissions-${role.key}`} onClick={() => toggleRoleDetails(role.key)}>{role.isSystem ? "View permissions" : "Edit role"}</button>
          <div className="people-edit-panel" id={`role-permissions-${role.key}`} hidden={!expandedRoleKeys.includes(role.key)}>
            <form onSubmit={(event) => void updateRole(event, role)}>
              {!role.isSystem && <div className="people-create-grid role-edit-fields">
                <label className="form-field"><span>Role name <b>*</b></span><input required maxLength={80} name={`name-${role.key}`} defaultValue={role.name} /></label>
                <label className="form-field"><span>Description</span><input maxLength={240} name={`description-${role.key}`} defaultValue={role.description} /></label>
              </div>}
              <PermissionSelector groups={permissionGroups} selected={role.permissions} disabled={role.isSystem} inputNamePrefix={`permission-${role.key}-`} />
              {!role.isSystem && <div className="people-edit-footer"><span>Changes apply on the user’s next request.</span><button className="quiet-button" type="submit" disabled={savingKey === role.key}>{savingKey === role.key ? "Saving…" : "Save role"}</button></div>}
            </form>
          </div>
        </article>)}
        {!data?.roles.length && <div className="people-empty-state">No roles are available.</div>}
      </div>
    </section>
  </div>;
}

function PermissionSelector({
  groups,
  selected,
  disabled = false,
  onToggle,
  inputNamePrefix,
}: {
  groups: [string, PermissionOption[]][];
  selected: string[];
  disabled?: boolean;
  onToggle?: (permission: string) => void;
  inputNamePrefix?: string;
}) {
  return <div className="role-permission-grid">
    {groups.map(([group, permissions]) => <fieldset className="people-role-fieldset" key={group}><legend>{group}</legend><div className="people-role-options">
      {permissions.map((permission) => <label className="people-role-option" key={permission.key}>
        <input
          type="checkbox"
          name={inputNamePrefix ? `${inputNamePrefix}${permission.key}` : undefined}
          checked={onToggle ? selected.includes(permission.key) : undefined}
          defaultChecked={!onToggle ? selected.includes(permission.key) : undefined}
          disabled={disabled}
          onChange={onToggle ? () => onToggle(permission.key) : undefined}
        />
        <span><strong>{permission.label}</strong><small>{permission.key}</small></span>
      </label>)}
    </div></fieldset>)}
  </div>;
}

async function loadRoles(): Promise<RolesResponse> {
  const response = await fetch("/api/admin/roles", { credentials: "same-origin" });
  const payload = await response.json().catch(() => null) as RolesResponse & { message?: unknown } | null;
  if (!response.ok || !payload || !Array.isArray(payload.roles) || !Array.isArray(payload.permissionCatalog)) {
    throw new Error(responseMessage(payload, "Roles could not be loaded."));
  }
  return payload;
}
