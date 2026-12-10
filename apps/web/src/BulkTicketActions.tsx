import { useEffect, useRef, useState } from "react";

type SelectedTicket = { id: string; apiId?: string };
type AssignmentOptions = { teams: { id: string; key: string; name: string }[]; agents: { id: string; displayName: string; teamIds: string[] }[] };
type BulkAction = "status" | "priority" | "assignment";

export function BulkTicketActions({ tickets, workspace, permissions, onComplete }: {
  tickets: SelectedTicket[];
  workspace: "Agent" | "Admin";
  permissions: string[];
  onComplete: (succeeded: string[], message: string) => void;
}) {
  const canStatus = permissions.includes("tickets.change_status");
  const canPriority = permissions.includes("tickets.edit");
  const canAssign = permissions.includes("tickets.assign");
  const availableActions: BulkAction[] = [canStatus && "status", canPriority && "priority", canAssign && "assignment"].filter((value): value is BulkAction => Boolean(value));
  const [action, setAction] = useState<BulkAction>(availableActions[0] ?? "status");
  const [value, setValue] = useState("");
  const [teamId, setTeamId] = useState("");
  const [assignmentOptions, setAssignmentOptions] = useState<AssignmentOptions | null>(null);
  const [assignmentError, setAssignmentError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  useEffect(() => { if (!availableActions.includes(action)) setAction(availableActions[0] ?? "status"); }, [action, availableActions.join("|")]);
  useEffect(() => {
    if (action !== "assignment" || !tickets[0]?.apiId) { setAssignmentOptions(null); setAssignmentError(""); return; }
    const controller = new AbortController();
    setAssignmentError(""); setAssignmentOptions(null);
    fetch(`/api/tickets/${encodeURIComponent(tickets[0].apiId)}/assignment-options?workspace=${workspace.toLowerCase()}`, { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error("Assignment options could not be loaded."); return response.json() as Promise<{ options: AssignmentOptions }>; })
      .then((result) => { setAssignmentOptions(result.options); setTeamId((current) => result.options.teams.some((team) => team.id === current) ? current : result.options.teams[0]?.id ?? ""); })
      .catch((error: unknown) => { if (!controller.signal.aborted) setAssignmentError(error instanceof Error ? error.message : "Assignment options could not be loaded."); });
    return () => controller.abort();
  }, [action, tickets[0]?.apiId, workspace]);

  const eligibleAgents = assignmentOptions?.agents.filter((agent) => agent.teamIds.includes(teamId)) ?? [];
  const valueRequired = action !== "assignment";
  const hasValue = action === "assignment" ? Boolean(teamId) : Boolean(value);

  async function apply() {
    if (!hasValue || !tickets.length || busy) return;
    const actionName = action === "status" ? "change status" : action === "priority" ? "change priority" : "change team and assignment";
    if (!window.confirm(`${actionName[0]!.toUpperCase()}${actionName.slice(1)} for ${tickets.length} selected ticket${tickets.length === 1 ? "" : "s"}? Tickets you cannot access or cannot edit will be skipped.`)) return;
    const controller = new AbortController(); request.current = controller; setBusy(true);
    try {
      const validTickets = tickets.filter((ticket): ticket is SelectedTicket & { apiId: string } => Boolean(ticket.apiId));
      const payload: Record<string, unknown> = { workspace: workspace.toLowerCase(), ticketIds: validTickets.map((ticket) => ticket.apiId), action };
      if (action === "status") payload.statusKey = value;
      if (action === "priority") payload.priorityKey = value;
      if (action === "assignment") { payload.teamId = teamId; payload.primaryAssigneeId = value || null; }
      const response = await fetch("/api/tickets/bulk/update", { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: controller.signal });
      if (!response.ok) throw new Error("The selected tickets could not be updated.");
      const result = await response.json() as { updatedIds: string[]; failedIds: string[] };
      if (controller.signal.aborted) return;
      const updatedSet = new Set(result.updatedIds);
      const failed = tickets.filter((ticket) => !ticket.apiId || !updatedSet.has(ticket.apiId)).map((ticket) => ticket.id);
      const succeeded = tickets.filter((ticket) => ticket.apiId && updatedSet.has(ticket.apiId)).map((ticket) => ticket.id);
      onComplete(succeeded, `${succeeded.length} updated${failed.length ? `; ${failed.length} could not be updated. Check access, permissions, and ticket status.` : "."}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      onComplete([], error instanceof Error ? error.message : "The selected tickets could not be updated.");
    } finally { if (request.current === controller) request.current = null; setBusy(false); }
  }

  if (!availableActions.length) return null;
  return <div className="bulk-ticket-actions" aria-label="Bulk ticket actions">
    <span>{tickets.length} selected</span>
    {availableActions.length > 1 && <label><span className="sr-only">Bulk action</span><select value={action} onChange={(event) => { setAction(event.target.value as BulkAction); setValue(""); }}><option value="status">Change status</option>{canPriority && <option value="priority">Change priority</option>}{canAssign && <option value="assignment">Change team or assignee</option>}</select></label>}
    {action === "status" && <label><span className="sr-only">New ticket status</span><select value={value} onChange={(event) => setValue(event.target.value)}><option value="">Choose status</option><option value="new">New</option><option value="in_progress">In progress</option><option value="waiting_on_requester">Waiting on requester</option><option value="resolved">Resolved</option><option value="cancelled">Cancelled</option></select></label>}
    {action === "priority" && <label><span className="sr-only">New ticket priority</span><select value={value} onChange={(event) => setValue(event.target.value)}><option value="">Choose priority</option>{["urgent", "high", "normal", "low"].map((priority) => <option key={priority} value={priority}>{priority[0]!.toUpperCase() + priority.slice(1)}</option>)}</select></label>}
    {action === "assignment" && <>
      {assignmentError && <span className="bulk-ticket-error" role="alert">{assignmentError}</span>}
      <label><span className="sr-only">Move tickets to team</span><select aria-label="Move tickets to team" value={teamId} disabled={!assignmentOptions} onChange={(event) => { setTeamId(event.target.value); setValue(""); }}><option value="">{assignmentOptions ? "Choose team" : "Loading teams…"}</option>{assignmentOptions?.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      <label><span className="sr-only">Assign selected tickets to an agent</span><select aria-label="Assign selected tickets to an agent" value={value} disabled={!assignmentOptions || !teamId} onChange={(event) => setValue(event.target.value)}><option value="">Leave in team queue</option>{eligibleAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.displayName}</option>)}</select></label>
    </>}
    <button className="quiet-button" type="button" disabled={!hasValue || !tickets.length || busy || (valueRequired && !value) || (action === "assignment" && !assignmentOptions)} onClick={() => void apply()}>{busy ? "Updating…" : "Apply to selected"}</button>
  </div>;
}
