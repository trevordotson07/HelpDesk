import { useEffect, useState, type FormEvent } from "react";
import { Check, Eye, Filter, Plus, Save, Trash2, X } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";
import { AdminSummaryTiles } from "./AdminSummaryTiles.js";
import { savedViewPriorityOptions, type SavedView, type SavedViewsResponse } from "./saved-views.js";
import { createRandomId } from "./random-id.js";

const defaultNewView = (): SavedView => ({
  id: `saved-view-${createRandomId()}`,
  name: "",
  color: "#5796bf",
  priorityKeys: ["high"],
  statusKeys: [], teamIds: [], assignee: "any", overdueOnly: false,
});

type TeamOption = { id: string; name: string };
function useViewTeams(): TeamOption[] {
  const [teams, setTeams] = useState<TeamOption[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/saved-views/teams", { credentials: "same-origin", signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<{ teams: TeamOption[] }> : { teams: [] })
      .then((payload) => { if (!controller.signal.aborted) setTeams(payload.teams); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return teams;
}
function viewChanged(a: SavedView, b: SavedView): boolean {
  return a.name.trim() !== b.name || a.color !== b.color || JSON.stringify(a.priorityKeys) !== JSON.stringify(b.priorityKeys)
    || JSON.stringify(a.statusKeys ?? []) !== JSON.stringify(b.statusKeys ?? [])
    || JSON.stringify(a.teamIds ?? []) !== JSON.stringify(b.teamIds ?? [])
    || (a.assignee ?? "any") !== (b.assignee ?? "any") || Boolean(a.overdueOnly) !== Boolean(b.overdueOnly);
}

function readMessage(value: unknown, fallback: string): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value.join(" ");
  return fallback;
}

async function savePersonalViews(customViews: SavedView[], disabledOrganizationViewIds: string[]): Promise<SavedViewsResponse> {
  const response = await fetch("/api/saved-views", {
    method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope: "personal", customViews, disabledOrganizationViewIds }),
  });
  const payload = await response.json().catch(() => null) as (SavedViewsResponse & { message?: unknown }) | null;
  if (!response.ok || !payload || !Array.isArray(payload.savedViews) || !Array.isArray(payload.organizationSavedViews) || !Array.isArray(payload.customSavedViews) || !Array.isArray(payload.disabledOrganizationViewIds)) {
    throw new Error(readMessage(payload?.message, "Saved views could not be saved."));
  }
  return payload;
}

export function AdminSavedViewsPage({ savedViews, organizationSavedViews, customSavedViews, disabledOrganizationViewIds, isPersonalized, onSavedViewsSaved }: {
  savedViews: SavedView[];
  organizationSavedViews: SavedView[];
  customSavedViews: SavedView[];
  disabledOrganizationViewIds: string[];
  isPersonalized: boolean;
  onSavedViewsSaved: (payload: SavedViewsResponse) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, SavedView>>({});
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newView, setNewView] = useState<SavedView>(defaultNewView);
  const [savingId, setSavingId] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const teams = useViewTeams();

  useEffect(() => {
    setDrafts(Object.fromEntries(customSavedViews.map((view) => [view.id, { ...view, priorityKeys: [...view.priorityKeys] }])));
  }, [customSavedViews]);

  async function persist(nextCustomViews: SavedView[], nextDisabledIds: string[], successMessage: string) {
    const payload = await savePersonalViews(nextCustomViews, nextDisabledIds);
    onSavedViewsSaved(payload);
    setMessage(successMessage);
  }

  async function createView(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setMessage(""); setIsCreating(true);
    try {
      const clean = { ...newView, name: newView.name.trim() };
      await persist([...customSavedViews, clean], disabledOrganizationViewIds, `${clean.name} added to your custom views.`);
      setNewView(defaultNewView());
      setShowCreateForm(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Saved view could not be created.");
    } finally { setIsCreating(false); }
  }

  async function saveView(view: SavedView) {
    setError(""); setMessage(""); setSavingId(view.id);
    try {
      const clean = { ...view, name: view.name.trim() };
      await persist(customSavedViews.map((item) => item.id === view.id ? clean : item), disabledOrganizationViewIds, `${clean.name} saved.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Saved view could not be updated.");
    } finally { setSavingId(""); }
  }

  async function removeView(view: SavedView) {
    setError(""); setMessage(""); setDeletingId(view.id);
    try {
      await persist(customSavedViews.filter((item) => item.id !== view.id), disabledOrganizationViewIds, `${view.name} removed.`);
      setDeletingId("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Saved view could not be removed.");
    } finally { setSavingId(""); }
  }

  async function toggleOrganizationView(view: SavedView) {
    const isEnabled = !disabledOrganizationViewIds.includes(view.id);
    const nextDisabledIds = isEnabled
      ? [...disabledOrganizationViewIds, view.id]
      : disabledOrganizationViewIds.filter((id) => id !== view.id);
    setError(""); setMessage(""); setSavingId(`shared:${view.id}`);
    try {
      await persist(customSavedViews, nextDisabledIds, `${view.name} ${isEnabled ? "hidden from" : "shown in"} your sidebar.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your sidebar views could not be updated.");
    } finally { setSavingId(""); }
  }

  async function resetToOrganizationDefaults() {
    setError(""); setMessage(""); setIsCreating(true);
    try {
      const response = await fetch("/api/saved-views/mine", { method: "DELETE", credentials: "same-origin" });
      const payload = await response.json().catch(() => null) as (SavedViewsResponse & { message?: unknown }) | null;
      if (!response.ok || !payload || !Array.isArray(payload.savedViews) || !Array.isArray(payload.organizationSavedViews) || !Array.isArray(payload.customSavedViews) || !Array.isArray(payload.disabledOrganizationViewIds)) {
        throw new Error(readMessage(payload?.message, "Your saved views could not be reset."));
      }
      onSavedViewsSaved(payload);
      setMessage("All organization views are enabled and your custom views were removed.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your saved views could not be reset.");
    } finally { setIsCreating(false); }
  }

  function updateDraft(id: string, updates: Partial<SavedView>) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id]!, ...updates } }));
  }

  function togglePriority(view: SavedView, key: string) {
    const next = view.priorityKeys.includes(key)
      ? view.priorityKeys.filter((priority) => priority !== key)
      : [...view.priorityKeys, key];
    updateDraft(view.id, { priorityKeys: next });
  }

  return <div className="admin-saved-views-page">
    <div className="page-heading-row teams-page-heading">
      <div><h1>Saved views</h1><p className="page-description">Choose which shared shortcuts appear in your sidebar and customize views for your own work.</p></div>
      <button type="button" className="primary-button people-add-button" onClick={() => { setNewView(defaultNewView()); setShowCreateForm(true); setError(""); setMessage(""); }}><Plus size={15} />Add custom view</button>
    </div>
    {error && !showCreateForm && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
    {message && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{message}</div>}

    {showCreateForm && <AdminCreateModal title="Add a custom view" description="Name a shortcut and choose which priorities it includes. It will appear only in your sidebar." onClose={() => setShowCreateForm(false)} busy={isCreating}>
      <form className="admin-create-form saved-view-create-form" onSubmit={(event) => void createView(event)}>
        {error && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
        <SavedViewFields view={newView} teams={teams} onChange={(updates) => setNewView((current) => ({ ...current, ...updates }))} />
        <div className="saved-view-form-footer"><span>Choose the ticket filters for this shortcut.</span><button className="primary-button" type="submit" disabled={isCreating || !newView.name.trim() || newView.priorityKeys.length === 0}><Plus size={14} />{isCreating ? "Adding…" : "Add custom view"}</button></div>
      </form>
    </AdminCreateModal>}

    <AdminSummaryTiles label="Saved view summary" metrics={[
      { label: "In my sidebar", value: savedViews.length, icon: <Eye size={15} /> },
      { label: "Shared views", value: organizationSavedViews.length, icon: <Filter size={15} />, tone: "blue" },
      { label: "Custom views", value: customSavedViews.length, icon: <Check size={15} />, tone: "violet" },
    ]} />

    <details className="panel saved-view-directory saved-view-section">
      <summary className="saved-view-section-heading"><span><strong>Organization views</strong><small>Turn shared shortcuts on or off for your sidebar. Only an admin can edit them.</small></span><span className="saved-view-section-count">{organizationSavedViews.length} shared</span></summary>
      <div className="saved-view-toggle-list">
        {organizationSavedViews.map((view) => <label className="saved-view-toggle-row" key={view.id}>
          <span className="saved-view-toggle-copy"><span className="nav-dot" style={{ backgroundColor: view.color }} /><span><strong>{view.name}</strong><small>{prioritySummary(view)}</small></span></span>
          <input type="checkbox" checked={!disabledOrganizationViewIds.includes(view.id)} disabled={savingId === `shared:${view.id}`} onChange={() => void toggleOrganizationView(view)} aria-label={`Show ${view.name} in my sidebar`} />
        </label>)}
        {organizationSavedViews.length === 0 && <p className="saved-view-section-empty">Your administrator has not added any shared views.</p>}
      </div>
    </details>

    <details className="panel saved-view-directory saved-view-section">
      <summary className="saved-view-section-heading"><span><strong>My custom views</strong><small>Edit the names, colors, and priority filters of shortcuts you created.</small></span><span className="saved-view-section-count">{customSavedViews.length} custom</span></summary>
      {customSavedViews.length ? <div className="saved-view-list">
        {customSavedViews.map((view) => {
          const draft = drafts[view.id] ?? view;
          const dirty = viewChanged(draft, view);
          return <details className="saved-view-editor" key={view.id}>
            <summary className="saved-view-editor-heading"><span className="nav-dot" style={{ backgroundColor: view.color }} /><span><strong>{view.name}</strong><small>{prioritySummary(view)}</small></span><span className="saved-view-shared-badge">Custom</span></summary>
            <div className="saved-view-editor-body">
              <div className="saved-view-editor-fields">
                <label className="form-field"><span>View name</span><input required maxLength={60} value={draft.name} onChange={(event) => updateDraft(view.id, { name: event.target.value })} /></label>
                <label className="form-field saved-view-color-field"><span>Marker color</span><span className="saved-view-color-control"><input type="color" value={draft.color} aria-label={`Marker color for ${view.name}`} onChange={(event) => updateDraft(view.id, { color: event.target.value })} /><code>{draft.color.toUpperCase()}</code></span></label>
              </div>
              <div className="saved-view-priorities"><strong>Include priorities</strong><div>{savedViewPriorityOptions.map((option) => <label key={option.key}><input type="checkbox" checked={draft.priorityKeys.includes(option.key)} onChange={() => togglePriority(draft, option.key)} /><span>{option.label}</span></label>)}</div></div>
              <SavedViewExtraFilters view={draft} teams={teams} onChange={(updates) => updateDraft(view.id, updates)} />
              <div className="saved-view-editor-footer"><span>Only your account is changed.</span><div>
                {deletingId === view.id ? <><span className="saved-view-confirm-label">Remove this view?</span><button type="button" className="quiet-button" onClick={() => setDeletingId("")}><X size={13} />Keep it</button><button type="button" className="quiet-button saved-view-delete-confirm" onClick={() => void removeView(view)}><Trash2 size={13} />Remove</button></> : <button type="button" className="quiet-button saved-view-delete" onClick={() => { setDeletingId(view.id); setError(""); setMessage(""); }}><Trash2 size={13} />Remove</button>}
                <button type="button" className="primary-button" onClick={() => void saveView(draft)} disabled={!dirty || !draft.name.trim() || draft.priorityKeys.length === 0 || savingId === view.id}><Save size={13} />{savingId === view.id ? "Saving…" : "Save changes"}</button>
              </div></div>
            </div>
          </details>;
        })}
      </div> : <div className="saved-view-empty"><span className="saved-replies-empty-icon"><Eye size={18} /></span><strong>No custom views yet</strong><p>Create a custom view to keep a personal priority filter in your sidebar.</p></div>}
    </details>

    {isPersonalized && <div className="saved-view-reset-row"><span>Restore all shared views and remove your custom views.</span><button type="button" className="quiet-button" disabled={isCreating} onClick={() => void resetToOrganizationDefaults()}>{isCreating ? "Resetting…" : "Reset my views"}</button></div>}
  </div>;
}

export function AdminOrganizationSavedViewsSettings({ organizationSavedViews, onSavedViewsSaved }: {
  organizationSavedViews: SavedView[];
  onSavedViewsSaved: (payload: SavedViewsResponse) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, SavedView>>({});
  const [newView, setNewView] = useState<SavedView>(defaultNewView);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [savingId, setSavingId] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const teams = useViewTeams();

  useEffect(() => {
    setDrafts(Object.fromEntries(organizationSavedViews.map((view) => [view.id, { ...view, priorityKeys: [...view.priorityKeys] }])));
  }, [organizationSavedViews]);

  async function persist(nextViews: SavedView[], successMessage: string) {
    const response = await fetch("/api/saved-views", {
      method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "organization", savedViews: nextViews }),
    });
    const payload = await response.json().catch(() => null) as (SavedViewsResponse & { message?: unknown }) | null;
    if (!response.ok || !payload || !Array.isArray(payload.savedViews) || !Array.isArray(payload.organizationSavedViews) || !Array.isArray(payload.customSavedViews) || !Array.isArray(payload.disabledOrganizationViewIds)) {
      throw new Error(readMessage(payload?.message, "Organization views could not be saved."));
    }
    onSavedViewsSaved(payload);
    setMessage(successMessage);
  }

  async function createView(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setMessage(""); setIsCreating(true);
    try {
      const clean = { ...newView, name: newView.name.trim() };
      await persist([...organizationSavedViews, clean], `${clean.name} added as a shared view.`);
      setNewView(defaultNewView()); setShowCreateForm(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Shared view could not be created.");
    } finally { setIsCreating(false); }
  }

  async function saveView(view: SavedView) {
    setError(""); setMessage(""); setSavingId(view.id);
    try {
      const clean = { ...view, name: view.name.trim() };
      await persist(organizationSavedViews.map((item) => item.id === view.id ? clean : item), `${clean.name} saved.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Shared view could not be updated.");
    } finally { setSavingId(""); }
  }

  async function removeView(view: SavedView) {
    setError(""); setMessage(""); setSavingId(view.id);
    try {
      await persist(organizationSavedViews.filter((item) => item.id !== view.id), `${view.name} removed from the organization defaults.`);
      setDeletingId("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Shared view could not be removed.");
    } finally { setSavingId(""); }
  }

  function updateDraft(id: string, updates: Partial<SavedView>) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id]!, ...updates } }));
  }

  function togglePriority(view: SavedView, key: string) {
    updateDraft(view.id, { priorityKeys: view.priorityKeys.includes(key) ? view.priorityKeys.filter((priority) => priority !== key) : [...view.priorityKeys, key] });
  }

  return <>
    {error && !showCreateForm && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
    {message && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{message}</div>}
    {showCreateForm && <AdminCreateModal title="Add an organization view" description="Create a shared shortcut that agents and administrators can enable in their sidebars." onClose={() => setShowCreateForm(false)} busy={isCreating}>
      <form className="admin-create-form saved-view-create-form" onSubmit={(event) => void createView(event)}>
        {error && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
        <SavedViewFields view={newView} teams={teams} onChange={(updates) => setNewView((current) => ({ ...current, ...updates }))} />
        <div className="saved-view-form-footer"><span>Shared filters apply to every account that enables this view.</span><button className="primary-button" type="submit" disabled={isCreating || !newView.name.trim() || newView.priorityKeys.length === 0}><Plus size={14} />{isCreating ? "Adding…" : "Add shared view"}</button></div>
      </form>
    </AdminCreateModal>}

    <details id="settings-saved-views" className="panel saved-view-directory saved-view-settings-section">
      <summary className="settings-card-heading saved-view-settings-heading">
        <span className="settings-heading-icon settings-heading-icon-blue"><Eye size={16} strokeWidth={1.7} /></span>
        <span className="settings-card-title"><strong>Organization saved views</strong><small>Define shared ticket shortcuts. Users can choose which ones appear in their own sidebar.</small></span>
        <span className="settings-status settings-status-ready"><i />{organizationSavedViews.length} shared</span>
      </summary>
      <div className="saved-view-settings-body">
        <div className="saved-view-settings-actions"><span>Changes apply across all agent and admin accounts.</span><button type="button" className="primary-button" onClick={() => { setNewView(defaultNewView()); setShowCreateForm(true); setError(""); setMessage(""); }}><Plus size={14} />Add shared view</button></div>
        {organizationSavedViews.length ? <div className="saved-view-list">
          {organizationSavedViews.map((view) => {
            const draft = drafts[view.id] ?? view;
            const dirty = viewChanged(draft, view);
            return <details className="saved-view-editor" key={view.id}>
              <summary className="saved-view-editor-heading"><span className="nav-dot" style={{ backgroundColor: view.color }} /><span><strong>{view.name}</strong><small>{prioritySummary(view)}</small></span><span className="saved-view-shared-badge">Shared</span></summary>
              <div className="saved-view-editor-body">
                <div className="saved-view-editor-fields">
                  <label className="form-field"><span>View name</span><input required maxLength={60} value={draft.name} onChange={(event) => updateDraft(view.id, { name: event.target.value })} /></label>
                  <label className="form-field saved-view-color-field"><span>Marker color</span><span className="saved-view-color-control"><input type="color" value={draft.color} aria-label={`Marker color for ${view.name}`} onChange={(event) => updateDraft(view.id, { color: event.target.value })} /><code>{draft.color.toUpperCase()}</code></span></label>
                </div>
                <div className="saved-view-priorities"><strong>Include priorities</strong><div>{savedViewPriorityOptions.map((option) => <label key={option.key}><input type="checkbox" checked={draft.priorityKeys.includes(option.key)} onChange={() => togglePriority(view, option.key)} /><span>{option.label}</span></label>)}</div></div>
                <SavedViewExtraFilters view={draft} teams={teams} onChange={(updates) => updateDraft(view.id, updates)} />
                <div className="saved-view-editor-footer"><span>Shared with all agents and administrators.</span><div>
                  {deletingId === view.id ? <><span className="saved-view-confirm-label">Remove this shared view?</span><button type="button" className="quiet-button" onClick={() => setDeletingId("")}><X size={13} />Keep it</button><button type="button" className="quiet-button saved-view-delete-confirm" onClick={() => void removeView(view)} disabled={savingId === view.id}><Trash2 size={13} />Remove</button></> : <button type="button" className="quiet-button saved-view-delete" onClick={() => { setDeletingId(view.id); setError(""); setMessage(""); }}><Trash2 size={13} />Remove</button>}
                  <button type="button" className="primary-button" onClick={() => void saveView(draft)} disabled={!dirty || !draft.name.trim() || draft.priorityKeys.length === 0 || savingId === view.id}><Save size={13} />{savingId === view.id ? "Saving…" : "Save changes"}</button>
                </div></div>
              </div>
            </details>;
          })}
        </div> : <div className="saved-view-empty"><span className="saved-replies-empty-icon"><Eye size={18} /></span><strong>No organization views</strong><p>Add a shared view so agents and administrators can enable a useful shortcut.</p></div>}
      </div>
    </details>
  </>;
}

function prioritySummary(view: SavedView): string {
  const parts = [view.priorityKeys.map((key) => savedViewPriorityOptions.find((option) => option.key === key)?.label ?? key).join(", ")];
  if (view.statusKeys?.length) parts.push(`${view.statusKeys.length} statuses`);
  if (view.teamIds?.length) parts.push(`${view.teamIds.length} teams`);
  if (view.assignee === "me") parts.push("assigned to me");
  if (view.assignee === "unassigned") parts.push("unassigned");
  if (view.overdueOnly) parts.push("overdue only");
  return parts.join(" · ");
}

function SavedViewFields({ view, teams, onChange }: { view: SavedView; teams: TeamOption[]; onChange: (updates: Partial<SavedView>) => void }) {
  function togglePriority(key: string) {
    onChange({ priorityKeys: view.priorityKeys.includes(key) ? view.priorityKeys.filter((item) => item !== key) : [...view.priorityKeys, key] });
  }
  return <>
    <label className="form-field"><span>View name <b>*</b></span><input autoFocus required maxLength={60} value={view.name} onChange={(event) => onChange({ name: event.target.value })} placeholder="e.g. Needs follow-up" /></label>
    <label className="form-field saved-view-color-field"><span>Marker color</span><span className="saved-view-color-control"><input type="color" value={view.color} aria-label="Saved view marker color" onChange={(event) => onChange({ color: event.target.value })} /><code>{view.color.toUpperCase()}</code></span></label>
    <div className="saved-view-priorities"><strong>Include priorities</strong><div>{savedViewPriorityOptions.map((option) => <label key={option.key}><input type="checkbox" checked={view.priorityKeys.includes(option.key)} onChange={() => togglePriority(option.key)} /><span>{option.label}</span></label>)}</div></div>
    <SavedViewExtraFilters view={view} teams={teams} onChange={onChange} />
  </>;
}

function SavedViewExtraFilters({ view, teams, onChange }: { view: SavedView; teams: TeamOption[]; onChange: (updates: Partial<SavedView>) => void }) {
  const statuses = [{ key: "new", label: "New" }, { key: "in_progress", label: "In progress" }, { key: "waiting_on_requester", label: "Waiting" }, { key: "resolved", label: "Resolved" }, { key: "closed", label: "Closed" }, { key: "cancelled", label: "Cancelled" }];
  return <div className="saved-view-extra-filters">
    <fieldset className="saved-view-priorities"><legend>Statuses <small>(none selected means all)</small></legend><div>{statuses.map((status) => <label key={status.key}><input type="checkbox" checked={(view.statusKeys ?? []).includes(status.key)} onChange={() => onChange({ statusKeys: (view.statusKeys ?? []).includes(status.key) ? (view.statusKeys ?? []).filter((key) => key !== status.key) : [...(view.statusKeys ?? []), status.key] })} /><span>{status.label}</span></label>)}</div></fieldset>
    <fieldset className="saved-view-priorities"><legend>Teams <small>(none selected means all visible teams)</small></legend><div>{teams.map((team) => <label key={team.id}><input type="checkbox" checked={(view.teamIds ?? []).includes(team.id)} onChange={() => onChange({ teamIds: (view.teamIds ?? []).includes(team.id) ? (view.teamIds ?? []).filter((id) => id !== team.id) : [...(view.teamIds ?? []), team.id] })} /><span>{team.name}</span></label>)}</div></fieldset>
    <label className="form-field"><span>Assignment</span><select value={view.assignee ?? "any"} onChange={(event) => onChange({ assignee: event.target.value as SavedView["assignee"] })}><option value="any">Any assignee</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option></select></label>
    <label className="saved-view-overdue"><input type="checkbox" checked={view.overdueOnly ?? false} onChange={(event) => onChange({ overdueOnly: event.target.checked })} /><span>Only tickets with an overdue service target</span></label>
  </div>;
}
