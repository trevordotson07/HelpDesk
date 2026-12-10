import { useEffect, useState } from "react";
import { Download, Ticket, Inbox, Clock } from "lucide-react";
import { AdminSummaryTiles } from "./AdminSummaryTiles.js";

type Report = {
  summary: { total: number; open: number; resolved: number; average_hours: number | null };
  teams: { name: string; total: number; open: number; unassigned: number }[];
  volume: { date: string; created: number; resolved: number }[];
  sla: { responseBreached: number; resolutionBreached: number } | null;
  slaCompliance: { responseMet: number; responseBreached: number; resolutionMet: number; resolutionBreached: number; daily: { date: string; responseMet: number; responseBreached: number; resolutionMet: number; resolutionBreached: number }[]; truncated: boolean } | null;
  tickets: { ticketNumber: string; title: string; requester: string; team: string; assignee: string | null; priority: string; status: string; createdAt: string; resolvedAt: string | null }[];
  ticketExportTruncated: boolean;
  teamOptions: { id: string; name: string }[];
  range: { from: string; to: string };
};

function localDateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function csvCell(value: string | number): string {
  const text = String(value);
  const safe = /^[\s]*[=+@\-\t\r]/.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function ReportsPage({ workspace }: { workspace: "Agent" | "Admin" }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [from, setFrom] = useState(() => { const date = new Date(); date.setDate(date.getDate() - 29); return localDateInput(date); });
  const [to, setTo] = useState(() => localDateInput(new Date()));
  const [teamId, setTeamId] = useState("");
  const [priority, setPriority] = useState("");
  const [status, setStatus] = useState("");
  const today = localDateInput(new Date());
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    if (!from || !to || from > to || to > today) {
      setError(to > today ? "The report end date cannot be in the future." : "Choose a valid report date range.");
      setLoading(false);
      return () => controller.abort();
    }
    setLoading(true);
    const query = new URLSearchParams({ workspace: workspace.toLowerCase(), from, to });
    query.set("timeZone", Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    if (teamId) query.set("teamId", teamId);
    if (priority) query.set("priority", priority);
    if (status) query.set("status", status);
    fetch(`/api/dashboard/reports?${query}`, { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const payload = await response.json().catch(() => null) as { message?: string | string[] } | null;
          const safeMessage = response.status === 400 && payload?.message ? (Array.isArray(payload.message) ? payload.message.join(" ") : payload.message) : null;
          throw new Error(safeMessage || "Reports could not be loaded. Try again.");
        }
        return response.json() as Promise<Report>;
      })
      .then((result) => { if (!controller.signal.aborted) setReport(result); })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Reports could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspace, from, to, teamId, priority, status]);

  function download() {
    if (!report) return;
    const rows: (string | number)[][] = [
      ["Metric", "Value"], ["Tickets created in period", report.summary.total], ["Open tickets created in period", report.summary.open],
      ["Tickets resolved in period", report.summary.resolved], ["Average resolution hours for tickets resolved in period", report.summary.average_hours ?? ""],
      ["Response targets overdue", report.sla?.responseBreached ?? "Not enabled"],
      ["Resolution targets overdue", report.sla?.resolutionBreached ?? "Not enabled"],
      [], ["SLA results for tickets created in the selected range"],
      ["Response target met", report.slaCompliance?.responseMet ?? "Not enabled"],
      ["Response target breached", report.slaCompliance?.responseBreached ?? "Not enabled"],
      ["Resolution target met", report.slaCompliance?.resolutionMet ?? "Not enabled"],
      ["Resolution target breached", report.slaCompliance?.resolutionBreached ?? "Not enabled"],
      [], ["Created date", "Response met", "Response breached", "Resolution met", "Resolution breached"],
      ...(report.slaCompliance?.daily.map((day) => [day.date, day.responseMet, day.responseBreached, day.resolutionMet, day.resolutionBreached]) ?? []),
      [], ["Team", "Total", "Open", "Unassigned"], ...report.teams.map((team) => [team.name, team.total, team.open, team.unassigned]),
      [], ["Date", "Created", "Resolved"], ...report.volume.map((day) => [day.date, day.created, day.resolved]),
      [], ["Ticket", "Title", "Requester", "Team", "Assignee", "Priority", "Status", "Created", "Resolved"],
      ...report.tickets.map((ticket) => [ticket.ticketNumber, ticket.title, ticket.requester, ticket.team, ticket.assignee ?? "", ticket.priority, ticket.status, ticket.createdAt, ticket.resolvedAt ?? ""]),
    ];
    const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "helpdesk-report.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="reports-page">
    <div className="page-heading-row"><div><h1>Reports</h1><p className="page-description">Review ticket volume, resolution and team workload in your workspace.</p></div><button className="quiet-button" onClick={download} disabled={!report}><Download size={16} /> Export CSV</button></div>
    <section className="report-filters" aria-label="Report filters">
      <label><span>Date from</span><input type="date" value={from} max={to > today ? today : to} onChange={(event) => setFrom(event.target.value)} /></label>
      <label><span>Date to</span><input type="date" value={to} min={from} max={today} onChange={(event) => setTo(event.target.value > today ? today : event.target.value)} /></label>
      <label><span>Team</span><select value={teamId} onChange={(event) => setTeamId(event.target.value)}><option value="">All teams</option>{report?.teamOptions.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      <label><span>Priority</span><select value={priority} onChange={(event) => setPriority(event.target.value)}><option value="">All priorities</option>{["urgent", "high", "normal", "low"].map((key) => <option key={key} value={key}>{key[0]!.toUpperCase() + key.slice(1)}</option>)}</select></label>
      <label><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{[["new", "New"], ["in_progress", "In progress"], ["waiting_on_requester", "Waiting on requester"], ["resolved", "Resolved"], ["closed", "Closed"], ["cancelled", "Cancelled"]].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    </section>
    {error && <p role="alert" className="settings-alert settings-alert-error">{error}</p>}
    {loading && <p role="status">Updating reports…</p>}
    {report && <>
      <AdminSummaryTiles label="Report summary" metrics={[
        { label: "Created in period", value: report.summary.total, icon: <Ticket size={18} /> },
        { label: "Open from period", value: report.summary.open, icon: <Inbox size={18} /> },
        { label: "Resolved in period", value: report.summary.resolved, icon: <Ticket size={18} />, tone: "violet" },
        { label: "Average resolution", value: report.summary.average_hours === null ? "—" : `${report.summary.average_hours} hrs`, icon: <Clock size={18} /> },
      ]} />
      <section className="panel"><div className="panel-heading"><div><h2>Team workload</h2><p>Tickets created during the selected date range</p></div></div>
        <div className="reports-table-wrap" role="region" aria-label="Team workload table" tabIndex={0}><table><thead><tr><th scope="col">Team</th><th scope="col">Total</th><th scope="col">Open</th><th scope="col">Unassigned</th></tr></thead><tbody>{report.teams.map((team, index) => <tr key={`${team.name}-${index}`}><th scope="row">{team.name}</th><td>{team.total}</td><td>{team.open}</td><td>{team.unassigned}</td></tr>)}</tbody></table></div>
        {report.teams.length === 0 && <p>No tickets match these filters in the selected period.</p>}
      </section>
      <section className="panel report-sla-panel"><div className="panel-heading"><div><h2>Service target performance</h2><p>Completed responses and resolutions for tickets created in the selected date range</p></div></div>
        {report.slaCompliance ? <>
          {report.slaCompliance.truncated && <p role="status">SLA results are calculated for the first 5,000 tickets. Narrow the filters for a complete result.</p>}
          <div className="report-sla-summary"><div><strong>{report.slaCompliance.responseMet}</strong><span>Responses met target</span></div><div><strong>{report.slaCompliance.responseBreached}</strong><span>Responses missed target</span></div><div><strong>{report.slaCompliance.resolutionMet}</strong><span>Resolutions met target</span></div><div><strong>{report.slaCompliance.resolutionBreached}</strong><span>Resolutions missed target</span></div></div>
          <p className="report-sla-current">Currently overdue · Response: {report.sla?.responseBreached ?? 0} · Resolution: {report.sla?.resolutionBreached ?? 0}</p>
          {report.slaCompliance.daily.length > 0 ? <div className="reports-table-wrap" role="region" aria-label="Daily service target results" tabIndex={0}><table><thead><tr><th scope="col">Ticket created</th><th scope="col">Responses met</th><th scope="col">Responses missed</th><th scope="col">Resolutions met</th><th scope="col">Resolutions missed</th></tr></thead><tbody>{report.slaCompliance.daily.map((day) => <tr key={day.date}><th scope="row">{day.date}</th><td>{day.responseMet}</td><td>{day.responseBreached}</td><td>{day.resolutionMet}</td><td>{day.resolutionBreached}</td></tr>)}</tbody></table></div> : <p>No response or resolution targets have completed in this date range.</p>}
        </> : <p>Service targets are not enabled.</p>}
      </section>
      <section className="panel"><div className="panel-heading"><div><h2>Ticket volume</h2><p>{report.range.from} to {report.range.to}</p></div></div><div className="reports-table-wrap" role="region" aria-label="Daily ticket volume table" tabIndex={0}><table><thead><tr><th scope="col">Date</th><th scope="col">Created</th><th scope="col">Resolved</th></tr></thead><tbody>{report.volume.map((day) => <tr key={day.date}><th scope="row">{day.date}</th><td>{day.created}</td><td>{day.resolved}</td></tr>)}</tbody></table></div></section>
      <section className="panel"><div className="panel-heading"><div><h2>Ticket details</h2><p>{report.tickets.length}{report.ticketExportTruncated ? "+" : ""} tickets created in this period · included in the CSV export</p></div></div>{report.ticketExportTruncated && <p role="status">Showing the first 5,000 matching tickets. Narrow the filters to export a smaller set.</p>}<div className="reports-table-wrap" role="region" aria-label="Ticket details table" tabIndex={0}><table><thead><tr><th scope="col">Ticket</th><th scope="col">Requester</th><th scope="col">Team</th><th scope="col">Priority</th><th scope="col">Status</th><th scope="col">Created</th></tr></thead><tbody>{report.tickets.slice(0, 100).map((ticket) => <tr key={ticket.ticketNumber}><th scope="row">{ticket.ticketNumber} · {ticket.title}</th><td>{ticket.requester}</td><td>{ticket.team}</td><td>{ticket.priority}</td><td>{ticket.status}</td><td>{new Date(ticket.createdAt).toLocaleDateString()}</td></tr>)}</tbody></table></div>{report.tickets.length > 100 && <p>Showing the first 100 rows here. Export CSV for up to 5,000 tickets.</p>}</section>
    </>}
  </div>;
}
