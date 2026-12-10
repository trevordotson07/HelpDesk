import { useEffect, useState } from "react";
import { Check, MessageSquareText, Send } from "lucide-react";

type Status = { configured: boolean; events: Record<string, boolean> };
const eventLabels: Record<string, string> = { new_ticket: "New tickets", ticket_assigned: "Assignment changes", ticket_resolved: "Resolved tickets", ticket_closed: "Closed tickets" };

export function TeamsNotificationsCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load(signal?: AbortSignal) {
    const response = await fetch("/api/admin/integrations/teams", { credentials: "same-origin", signal });
    if (!response.ok) throw new Error("Teams alert settings could not be loaded.");
    setStatus(await response.json() as Status);
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((error: unknown) => { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Teams alert settings could not be loaded."); });
    return () => controller.abort();
  }, []);

  async function testConnection() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/integrations/teams/test", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(payload?.message || "The Teams test message could not be sent.");
      }
      setMessage("Test message sent. Check the channel and workflow run history.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The Teams test message could not be sent."); }
    finally { setBusy(false); }
  }

  return <details id="settings-teams" className="panel settings-card settings-collapsible-card teams-notifications-card">
    <summary className="panel-heading settings-card-heading settings-collapsible-heading">
      <div className="settings-heading-icon settings-heading-icon-blue"><MessageSquareText size={16} strokeWidth={1.7} /></div>
      <div className="settings-card-title"><h2>Microsoft Teams alerts</h2><p>Send ticket updates to a Teams channel through a Workflows webhook.</p></div>
      <span className={`settings-status ${status?.configured ? "settings-status-success" : ""}`}><span />{status ? status.configured ? "Webhook configured" : "Not configured" : message ? "Unavailable" : "Checking…"}</span>
    </summary>
    <div className="settings-collapsible-content">
      {status?.configured ? <>
        <p className="teams-notification-help">The webhook URL stays on the server and is never shown here. Event switches are managed in the server environment.</p>
        <div className="teams-notification-events">{Object.entries(eventLabels).map(([key, label]) => <span className={status.events[key] ? "is-enabled" : ""} key={key}>{status.events[key] ? <Check size={13} /> : <span className="teams-event-dot" />}{label}</span>)}</div>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void testConnection()}><Send size={14} />{busy ? "Sending…" : "Send test message"}</button>
      </> : <div className="settings-callout"><span>Configure a Teams Workflows webhook on the server, then restart HelpDesk. See the Teams notifications guide for setup steps.</span></div>}
      {message && <p className="teams-notification-message" role="status">{message}</p>}
    </div>
  </details>;
}
