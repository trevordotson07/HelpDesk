import { useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";

type Summary = {
  database: "available" | "unavailable";
  outgoingEmail: string;
  teams: string;
  inboundEmail: string;
  inboundMailStatus: { available:boolean; lastStatus: string | null; lastCheckedAt: string | null; pending: number };
  deliveryQueue: { available:boolean; emailPending: number; emailFailed: number; teamsPending: number; teamsFailed: number };
  backup: { nextRunAt?: string; durationMs?: number; status: "overdue" | "ok" | "failed" | "unknown"; checkedAt: string | null; latestSnapshotAt: string | null };
};

export function OperationsCard() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function refresh() {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/operations", { credentials: "same-origin" });
      if (!response.ok) throw new Error("Server status could not be loaded.");
      setSummary(await response.json() as Summary);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Server status could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);
  return <details id="settings-operations" className="panel settings-card settings-collapsible-card operations-card">
    <summary className="panel-heading settings-card-heading settings-collapsible-heading"><span className="settings-heading-icon settings-heading-icon-blue"><Activity size={16} /></span><span className="settings-card-title"><h2>Server operations</h2><p>Check database, delivery queue, and scheduled backup status.</p></span></summary>
    <div className="operations-content">
      <button type="button" className="quiet-button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={14} />{loading ? "Checking…" : "Refresh status"}</button>
      {error && <p role="alert" className="settings-alert settings-alert-error">{error}</p>}
      {summary && <dl className="operations-grid">
        <div><dt>Database</dt><dd>{summary.database === "available" ? "Available" : "Unavailable"}</dd></div>
        <div><dt>Outgoing email</dt><dd>{summary.outgoingEmail === "configured" ? "Configured" : "Not configured"}</dd></div>
        <div><dt>Teams delivery</dt><dd>{summary.teams === "configured" ? "Configured" : "Not configured"}</dd></div>
        <div><dt>Incoming mailbox</dt><dd>{!summary.inboundMailStatus.available ? "Status unavailable" : summary.inboundEmail === "not_configured" ? "Not configured" : `${summary.inboundEmail.replaceAll("_", " ")} · ${summary.inboundMailStatus.pending} pending`}</dd></div>
        <div><dt>Mailbox polling</dt><dd>{!summary.inboundMailStatus.available ? "Status unavailable" : summary.inboundMailStatus.lastStatus ? `${summary.inboundMailStatus.lastStatus}${summary.inboundMailStatus.lastCheckedAt ? ` · ${new Date(summary.inboundMailStatus.lastCheckedAt).toLocaleString()}` : ""}` : "No poll recorded"}</dd></div>
        <div><dt>Email queue</dt><dd>{summary.deliveryQueue.available ? `${summary.deliveryQueue.emailPending} pending · ${summary.deliveryQueue.emailFailed} failed` : "Status unavailable"}</dd></div>
        <div><dt>Teams queue</dt><dd>{summary.deliveryQueue.available ? `${summary.deliveryQueue.teamsPending} pending · ${summary.deliveryQueue.teamsFailed} failed` : "Status unavailable"}</dd></div>
        <div><dt>Scheduled backup</dt><dd>{summary.backup.status === "ok" ? "Last run succeeded" : summary.backup.status === "failed" ? "Last run failed" : summary.backup.status === "overdue" ? "Overdue" : "No run recorded"}</dd></div>
        {summary.backup.nextRunAt && <div><dt>Next backup expected</dt><dd>{new Date(summary.backup.nextRunAt).toLocaleString()}</dd></div>}
        <div><dt>Latest snapshot</dt><dd>{summary.backup.latestSnapshotAt ? new Date(summary.backup.latestSnapshotAt).toLocaleString() : "None found"}</dd></div>
      </dl>}
      <p className="settings-hint">Backup status reflects the optional scheduled backup worker. Verify snapshots regularly before relying on them.</p>
    </div>
  </details>;
}
