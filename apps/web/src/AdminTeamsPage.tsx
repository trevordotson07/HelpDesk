import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Network, Plus, Save, ShieldCheck, Users } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";
import { AdminSummaryTiles } from "./AdminSummaryTiles.js";

interface ManagedTeam {
  id: string;
  key: string;
  name: string;
  description: string;
  isDefault: boolean;
  isActive: boolean;
}

interface TeamAgent {
  id: string;
  displayName: string;
  email: string;
  teamIds: string[];
}

interface TeamsData {
  teams: ManagedTeam[];
  agents: TeamAgent[];
}

export function AdminTeamsPage() {
  const [data, setData] = useState<TeamsData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [savingId, setSavingId] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    loadTeams().then((result) => { if (active) setData(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Teams could not be loaded."); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, []);

  const visibleAgents = useMemo(() => {
    const query = memberSearch.trim().toLowerCase();
    return (data?.agents ?? []).filter((agent) => !query || `${agent.displayName} ${agent.email}`.toLowerCase().includes(query));
  }, [data, memberSearch]);

  async function createTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setMessage(""); setIsCreating(true);
    try {
      const response = await fetch("/api/admin/teams", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName, description: newDescription }),
      });
      const payload = await response.json().catch(() => null) as TeamsData & { message?: string | string[] } | null;
      if (!response.ok || !payload || !Array.isArray(payload.teams)) throw new Error(readMessage(payload?.message, "The team could not be created."));
      setData(payload); setNewName(""); setNewDescription(""); setShowCreateForm(false); setMessage("Team created. Add agents and set its routing in Forms & categories.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The team could not be created.");
    } finally { setIsCreating(false); }
  }

  async function saveTeam(team: ManagedTeam, draft: { name: string; description: string; isActive: boolean; isDefault: boolean; agentIds: string[] }) {
    setError(""); setMessage(""); setSavingId(team.id);
    try {
      const response = await fetch(`/api/admin/teams/${encodeURIComponent(team.id)}`, {
        method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      const payload = await response.json().catch(() => null) as TeamsData & { message?: string | string[] } | null;
      if (!response.ok || !payload || !Array.isArray(payload.teams)) throw new Error(readMessage(payload?.message, "Team changes could not be saved."));
      setData(payload); setMessage(`${draft.name} updated.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Team changes could not be saved.");
    } finally { setSavingId(""); }
  }

  return <div className="admin-teams-page">
    <div className="page-heading-row teams-page-heading">
      <div><h1>Teams &amp; routing</h1><p className="page-description">Organize agents into teams, choose the shared default, and route request categories to the right queue.</p></div>
      <button type="button" className="primary-button people-add-button" onClick={() => { setShowCreateForm(true); setError(""); setMessage(""); }}><Plus size={15} />Create team</button>
    </div>
    {error && !showCreateForm && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
    {message && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{message}</div>}

    {showCreateForm && <AdminCreateModal title="Create a team" description="Add a team for a separate support queue. You can assign agents and configure routing after creation." onClose={() => setShowCreateForm(false)} busy={isCreating}>
      <form className="admin-create-form teams-create-fields" onSubmit={(event) => void createTeam(event)}>
        {error && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
        <label className="form-field"><span>Team name <b>*</b></span><input required maxLength={80} value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="e.g. Workplace technology" /></label>
        <label className="form-field"><span>Description</span><input maxLength={240} value={newDescription} onChange={(event) => setNewDescription(event.target.value)} placeholder="What this team supports" /></label>
        <button className="primary-button teams-create-button" type="submit" disabled={isCreating || !newName.trim()}><Plus size={14} />{isCreating ? "Creating…" : "Create team"}</button>
      </form>
    </AdminCreateModal>}

    <AdminSummaryTiles label="Team summary" metrics={[
      { label: "Total teams", value: isLoading ? "…" : data?.teams.length ?? 0, icon: <Network size={15} /> },
      { label: "Active teams", value: isLoading ? "…" : data?.teams.filter((team) => team.isActive).length ?? 0, icon: <Check size={15} />, tone: "blue" },
      { label: "Agents in teams", value: isLoading ? "…" : new Set((data?.agents ?? []).filter((agent) => agent.teamIds.length > 0).map((agent) => agent.id)).size, icon: <Users size={15} />, tone: "violet" },
    ]} />

    <section className="panel teams-directory" aria-labelledby="teams-directory-title">
      <div className="panel-heading teams-directory-heading">
        <div><h2 id="teams-directory-title">Organization teams</h2><p>{data?.teams.length ?? 0} team{data?.teams.length === 1 ? "" : "s"} · category routing is managed in Forms &amp; categories</p></div>
        {data && data.agents.length > 0 && <label className="people-search teams-member-search"><Users size={14} /><input type="search" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Find an agent" aria-label="Find an agent" /></label>}
      </div>
      {isLoading ? <div className="forms-loading">Loading teams…</div> : data?.teams.length ? <div className="teams-list">
        {data.teams.map((team) => <TeamEditor
          key={team.id}
          team={team}
          memberIds={data.agents.filter((agent) => agent.teamIds.includes(team.id)).map((agent) => agent.id)}
          agents={visibleAgents}
          totalAgents={data.agents.length}
          saving={savingId === team.id}
          onSave={(draft) => void saveTeam(team, draft)}
        />)}
      </div> : <div className="people-empty-state">No teams are available.</div>}
    </section>
  </div>;
}

function TeamEditor({
  team, memberIds, agents, totalAgents, saving, onSave,
}: {
  team: ManagedTeam;
  memberIds: string[];
  agents: TeamAgent[];
  totalAgents: number;
  saving: boolean;
  onSave: (draft: { name: string; description: string; isActive: boolean; isDefault: boolean; agentIds: string[] }) => void;
}) {
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description);
  const [isActive, setIsActive] = useState(team.isActive);
  const [isDefault, setIsDefault] = useState(team.isDefault);
  const [agentIds, setAgentIds] = useState(memberIds);
  const memberKey = memberIds.join(",");

  useEffect(() => {
    setName(team.name); setDescription(team.description); setIsActive(team.isActive); setIsDefault(team.isDefault);
    setAgentIds(memberIds);
  }, [team, memberKey]);

  function toggleAgent(agentId: string) {
    setAgentIds((current) => current.includes(agentId) ? current.filter((id) => id !== agentId) : [...current, agentId]);
  }

  const selectedCount = agentIds.length;
  return <details className="team-card">
    <summary className="team-card-heading">
      <div className="team-card-identity"><span className="team-icon"><Network size={16} /></span><div><strong>{team.name}</strong><code>{team.key}</code></div></div>
      <div className="team-card-badges">
        {team.isDefault && <span className="team-default-pill"><Check size={11} />Default</span>}
        <span className={`settings-status ${team.isActive ? "settings-status-ready" : ""}`}><i />{team.isActive ? "Active" : "Inactive"}</span>
      </div>
    </summary>
    <form className="team-card-form" onSubmit={(event) => {
    event.preventDefault();
    onSave({ name: name.trim(), description: description.trim(), isActive, isDefault, agentIds });
  }}>
    <div className="teams-edit-grid">
      <label className="form-field"><span>Team name <b>*</b></span><input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="form-field"><span>Description</span><input maxLength={240} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional description" /></label>
    </div>
    <div className="team-options">
      <label className="forms-active-row"><span><strong>Active team</strong><small>Inactive teams cannot receive new category routing.</small></span><input type="checkbox" checked={isActive} disabled={team.isDefault} onChange={(event) => setIsActive(event.target.checked)} /></label>
      <label className="forms-active-row"><span><strong>Shared default team</strong><small>New agents are added to the current default team.</small></span><input type="checkbox" checked={isDefault} disabled={team.isDefault} onChange={(event) => { setIsDefault(event.target.checked); if (event.target.checked) setIsActive(true); }} /></label>
    </div>
    <div className="team-members-section">
      <div className="team-members-heading"><div><strong>Team members</strong><small>{selectedCount} assigned · agents can belong to multiple teams</small></div><Users size={15} /></div>
      {totalAgents === 0 ? <p className="teams-no-agents">No active accounts currently have team-ticket access. Assign an agent role in People &amp; roles first.</p> : agents.length === 0 ? <p className="teams-no-agents">No agents match this search.</p> : <div className="teams-member-list">
        {agents.map((agent) => <label className="teams-member-option" key={agent.id}>
          <input type="checkbox" checked={agentIds.includes(agent.id)} onChange={() => toggleAgent(agent.id)} />
          <span><strong>{agent.displayName}</strong><small>{agent.email}</small></span>
        </label>)}
      </div>}
    </div>
    <div className="team-save-row"><span><ShieldCheck size={13} />Routing changes apply to new tickets.</span><button className="quiet-button" type="submit" disabled={saving || !name.trim()}><Save size={13} />{saving ? "Saving…" : "Save team"}</button></div>
    </form>
  </details>;
}

async function loadTeams(): Promise<TeamsData> {
  const response = await fetch("/api/admin/teams", { credentials: "same-origin" });
  const payload = await response.json().catch(() => null) as TeamsData & { message?: string | string[] } | null;
  if (!response.ok || !payload || !Array.isArray(payload.teams) || !Array.isArray(payload.agents)) {
    throw new Error(readMessage(payload?.message, "Teams could not be loaded."));
  }
  return payload;
}

function readMessage(message: string | string[] | undefined, fallback: string): string {
  return Array.isArray(message) ? message.join(" ") : message || fallback;
}
