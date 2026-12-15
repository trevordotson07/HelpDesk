import { useEffect, useState } from "react";
import { Inbox, RefreshCw } from "lucide-react";

type Incoming = { reviewError?: string; id: string; from: string; subject: string; body: string; receivedAt: string; attachments: Array<{ name: string; contentType: string }> };
type Payload = { total: number; messages: Incoming[]; polling: { provider: string; status: string; checkedAt: string; message: string | null } | null };

export function InboundMailboxCard() {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [ticketNumbers, setTicketNumbers] = useState<Record<string, string>>({});
  const [connectionResult,setConnectionResult]=useState('');
  const [testing,setTesting]=useState(false);
  const [from,setFrom]=useState('');
  const [to,setTo]=useState(new Date().toISOString().slice(0,10));
  const [scanning,setScanning]=useState(false);
  const [scanResult,setScanResult]=useState('');
  const [page,setPage] = useState(1);
  async function refresh() {
    try {
      const response = await fetch(`/api/admin/inbound-mail?page=${page}`, { credentials: "same-origin" });
      if (!response.ok) throw new Error("Incoming messages could not be loaded.");
      const next = await response.json() as Payload;
      if (!next.messages.length && page > 1) { setPage(page - 1); return; }
      setPayload(next);
      setTicketNumbers((current) => Object.fromEntries(next.messages.map((message) => [message.id, current[message.id] ?? message.subject.match(/\bHD-[1-9]\d{0,18}\b/i)?.[0]?.toUpperCase() ?? ""])));
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Incoming messages could not be loaded."); }
  }
  useEffect(() => { void refresh(); }, [page]);
  async function review(message: Incoming, action: "accept" | "reject") {
    if (action === "reject" && !window.confirm(`Reject the message from ${message.from}?`)) return;
    if (action === "accept" && !window.confirm(`Accept this email from ${message.from} into HelpDesk? Verify the sender and message first.`)) return;
    setBusy(message.id); setError("");
    try {
      const response = await fetch(`/api/admin/inbound-mail/${encodeURIComponent(message.id)}/${action}`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "accept" ? { ticketNumber: ticketNumbers[message.id]?.trim() ?? "" } : {}),
      });
      const result = await response.json().catch(() => null) as { message?: string | string[] } | null;
      if (!response.ok) throw new Error(Array.isArray(result?.message) ? result.message.join(" ") : result?.message ?? "The message could not be reviewed.");
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The message could not be reviewed."); }
    finally { setBusy(""); }
  }
  return <details id="settings-inbound-mail" className="panel settings-card settings-collapsible-card inbound-mail-card">
    <summary className="panel-heading settings-card-heading settings-collapsible-heading"><span className="settings-heading-icon settings-heading-icon-blue"><Inbox size={16} /></span><span className="settings-card-title"><h2>Incoming mailbox</h2><p>Review messages before they create or update tickets.</p></span><span className="settings-status">{payload?.total ?? 0} pending</span></summary>
    <div className="operations-content">
      <button type="button" disabled={testing} onClick={async()=>{
        setTesting(true);setConnectionResult('');
        try{const r=await fetch('/api/admin/inbound-mail/test-connection',{method:'POST'});const result=await r.json() as {message:string};setConnectionResult(r.ok?result.message:'Connection test unavailable.');}
        catch{setConnectionResult('Connection test unavailable.');}finally{setTesting(false);}
      }}>{testing?'Testing…':'Test connection'}</button>
      {connectionResult&&<p role="status">{connectionResult}</p>}
      <details><summary>Scan a past date range</summary>
        <form className="admin-create-form" onSubmit={async e=>{
          e.preventDefault();
          if(!window.confirm('Scan this mailbox range for messages to review? Existing messages will be kept.'))return;
          setScanning(true);setScanResult('');
          try{
            const response=await fetch('/api/admin/inbound-mail/catch-up',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({from,to})});
            const result=await response.json() as {ok:boolean;message:string;scanned?:number;added?:number;truncated?:boolean};
            setScanResult(response.ok?`${result.message} ${result.scanned??0} scanned, ${result.added??0} added.${result.truncated?' Limit reached. Use a narrower date range.':''}`:'The scan could not be started. Check the dates and try again.');
            await refresh();
          }catch{setScanResult('The scan could not be completed.');}finally{setScanning(false);}
        }}>
          <p>Search up to 30 days in UTC. Each scan reviews at most 500 messages and leaves the mailbox unchanged.</p>
          <label>From<input type="date" required max={to} value={from} onChange={e=>setFrom(e.target.value)}/></label>
          <label>Through<input type="date" required min={from} max={new Date().toISOString().slice(0,10)} value={to} onChange={e=>setTo(e.target.value)}/></label>
          <button type="submit" disabled={scanning}>{scanning?'Scanning…':'Scan mailbox'}</button>
        </form>
        {scanResult&&<p role="status">{scanResult}</p>}
      </details>
      <button type="button" className="quiet-button" onClick={() => void refresh()}><RefreshCw size={14} />Refresh messages</button>
      {payload && payload.total > 25 && <div><button type="button" disabled={page === 1} onClick={()=>setPage(page-1)}>Previous</button> Page {page} of {Math.ceil(payload.total / 25)} <button type="button" disabled={page * 25 >= payload.total} onClick={()=>setPage(page+1)}>Next</button></div>}
      {payload?.polling && <p className="settings-hint">{payload.polling.provider.replaceAll("_", " ")} polling {payload.polling.status === "ok" ? "succeeded" : "failed"} at {new Date(payload.polling.checkedAt).toLocaleString()}. {payload.polling.message}</p>}
      {error && <p className="settings-alert settings-alert-error" role="alert">{error}</p>}
      {payload && !error && !payload.messages.length && <p className="settings-hint">No messages are waiting for review.</p>}
      {payload?.messages.map((message) => <article className="inbound-mail-item" key={message.id}>
        {message.reviewError && <p role="alert">{message.reviewError}</p>}
        <header><strong>{message.subject}</strong><small>{new Date(message.receivedAt).toLocaleString()}</small></header>
        <p><strong>From:</strong> {message.from}</p><p className="inbound-mail-body">{message.body || "No plain-text body"}</p>
        {message.attachments.length > 0 && <div className="inbound-mail-files"><strong>{message.attachments.length} {message.attachments.length === 1 ? "attachment" : "attachments"}</strong>{message.attachments.map((file, index) => <a key={`${file.name}:${index}`} href={`/api/admin/inbound-mail/${encodeURIComponent(message.id)}/attachments/${index}`} target="_blank" rel="noreferrer">{file.name}</a>)}</div>}
        <div className="inbound-mail-actions"><label>Existing ticket number <input value={ticketNumbers[message.id] ?? ""} onChange={(event) => setTicketNumbers((current) => ({ ...current, [message.id]: event.target.value }))} placeholder="Leave blank for new ticket" /></label><button type="button" className="quiet-button" disabled={busy === message.id} onClick={() => void review(message, "reject")}>Reject</button><button type="button" className="primary-button" disabled={Boolean(message.reviewError) || busy === message.id} onClick={() => void review(message, "accept")}>{busy === message.id ? "Saving…" : "Accept message"}</button></div>
      </article>)}
    </div>
  </details>;
}
