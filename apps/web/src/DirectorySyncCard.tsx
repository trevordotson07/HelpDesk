import { useEffect, useState } from "react";
import { Eye, Users } from "lucide-react";

type EmailReview = { userId: string; currentEmail: string; directoryEmail: string };
type DirectoryPreview = {
  scanned: number;
  managedAccounts: number;
  newAccounts: { email: string; name: string }[];
  existingAccounts: { email: string; name: string }[];
  emailChanges: { userId: string; name: string; currentEmail: string; directoryEmail: string }[];
  roleChanges: { userId: string; email: string; name: string; rolesToAdd: string[]; rolesToRemove: string[] }[];
  deactivationCandidates: { userId: string; email: string; name: string }[];
  duplicateEmails: string[];
  message: string;
};

export function DirectorySyncCard({ onSynced }: { onSynced?: () => void }) {
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [review, setReview] = useState<EmailReview[]>([]);
  const [preview, setPreview] = useState<DirectoryPreview | null>(null);
  useEffect(() => { fetch("/api/admin/directory").then((response) => response.ok ? response.json() : null).then((value) => setConfigured(value?.configured === true)).catch(() => undefined); }, []);

  async function request(path: string) {
    const response = await fetch(`/api/admin/directory/${path}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" });
    const value = await response.json();
    if (!response.ok) throw new Error(typeof value.message === "string" ? value.message : "Directory request failed.");
    return value;
  }

  async function previewChanges() {
    setBusy(true); setMessage(""); setPreview(null);
    try { const value = await request("preview") as DirectoryPreview; setPreview(value); setMessage(value.message); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Directory preview failed."); }
    finally { setBusy(false); }
  }

  async function sync() {
    setBusy(true); setMessage(""); setReview([]); setPreview(null);
    try {
      const value = await request("sync");
      setMessage(`${value.created} accounts imported and ${value.updated || 0} updated from ${value.scanned} directory entries.`);
      setReview(Array.isArray(value.accountsNeedingReview) ? value.accountsNeedingReview : []);
      onSynced?.();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Directory sync failed."); }
    finally { setBusy(false); }
  }

  async function approve(account: EmailReview) {
    if (!window.confirm(`Change ${account.currentEmail} to ${account.directoryEmail}? Confirm that both addresses belong to the same person. Their sessions and pending password resets will be revoked. Their password and connected Google, Microsoft, and Apple sign-in methods remain valid.`)) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/directory/approve-email", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...account, confirm: true }) });
      const value = await response.json();
      if (!response.ok) throw new Error(typeof value.message === "string" ? value.message : "Unable to update this account.");
      setReview((current) => current.filter((item) => item.userId !== account.userId));
      setMessage("Email updated. Run directory import again to apply current group roles.");
      onSynced?.();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to update this account."); }
    finally { setBusy(false); }
  }

  return <details className="panel directory-sync-card">
    <summary className="panel-heading directory-sync-heading"><span className="settings-heading-icon settings-heading-icon-blue"><Users size={16} /></span><span><strong>Directory import</strong><small>Import requester accounts from LDAP or Active Directory.</small></span><span className={`settings-status ${configured ? "settings-status-ready" : "settings-status-off"}`}><i />{configured ? "LDAPS configured" : "Not configured"}</span></summary>
    <div className="directory-sync-content">
      <p>{configured ? "Preview membership changes before importing accounts. Group roles only affect standard requester or agent access." : "Ask your server administrator to configure LDAPS in the environment file. See the directory setup guide."}</p>
      <div className="directory-sync-actions"><button type="button" className="secondary-button" disabled={!configured || busy} onClick={() => void previewChanges()}><Eye size={14} />{busy ? "Checking…" : "Preview changes"}</button><button type="button" className="primary-button" disabled={!configured || busy} onClick={() => void sync()}>{busy ? "Importing…" : "Import directory users"}</button></div>
      {message && <p className="directory-sync-message" role="status">{message}</p>}
      {preview && <section className="directory-preview" aria-label="Directory change preview">
        <div className="directory-preview-stats"><span><strong>{preview.scanned}</strong><small>Directory entries</small></span><span><strong>{preview.newAccounts.length}</strong><small>New accounts</small></span><span><strong>{preview.existingAccounts.length}</strong><small>Existing email conflicts</small></span><span><strong>{preview.emailChanges.length}</strong><small>Email reviews</small></span><span><strong>{preview.roleChanges.length}</strong><small>Role reviews</small></span><span><strong>{preview.deactivationCandidates.length}</strong><small>Missing accounts</small></span></div>
        <p className="directory-preview-warning">This is a read-only preview. It does not remove roles, disable accounts, or import users. Confirm suggested access changes with your organization before changing accounts.</p>
        {preview.newAccounts.length > 0 && <div><h3>Would be imported</h3><ul>{preview.newAccounts.slice(0, 50).map((account) => <li key={account.email}>{account.name} · {account.email}</li>)}</ul>{preview.newAccounts.length > 50 && <small>Showing 50 of {preview.newAccounts.length} accounts.</small>}</div>}
        {preview.existingAccounts.length > 0 && <div><h3>Existing HelpDesk accounts</h3><p>These email addresses already belong to accounts that were not imported from this directory, so the import will skip them.</p><ul>{preview.existingAccounts.slice(0, 50).map((account) => <li key={account.email}>{account.name} · {account.email}</li>)}</ul>{preview.existingAccounts.length > 50 && <small>Showing 50 of {preview.existingAccounts.length} accounts.</small>}</div>}
        {preview.emailChanges.length > 0 && <div><h3>Managed account email changes</h3><p>Import will hold these changes for administrator review and skip role or profile updates until they are approved.</p><ul>{preview.emailChanges.slice(0, 50).map((account) => <li key={account.userId}><strong>{account.name}</strong><span>{account.currentEmail} → {account.directoryEmail}</span></li>)}</ul>{preview.emailChanges.length > 50 && <small>Showing 50 of {preview.emailChanges.length} accounts.</small>}</div>}
        {preview.roleChanges.length > 0 && <div><h3>Group role differences to review</h3><ul>{preview.roleChanges.map((account) => <li key={account.userId}><strong>{account.name}</strong> · {account.email}<span>{account.rolesToAdd.length > 0 && ` Add: ${account.rolesToAdd.join(", ")}.`}{account.rolesToRemove.length > 0 && ` Potentially remove: ${account.rolesToRemove.join(", ")}.`}</span></li>)}</ul></div>}
        {preview.deactivationCandidates.length > 0 && <div><h3>Managed accounts missing from directory</h3><ul>{preview.deactivationCandidates.slice(0, 50).map((account) => <li key={account.userId}>{account.name} · {account.email}<span>Review whether this account should be disabled.</span></li>)}</ul>{preview.deactivationCandidates.length > 50 && <small>Showing 50 of {preview.deactivationCandidates.length} accounts.</small>}</div>}
        {preview.duplicateEmails.length > 0 && <div><h3>Duplicate directory email addresses</h3><p>{preview.duplicateEmails.join(", ")}. These entries are not included as new accounts.</p></div>}
        {!preview.newAccounts.length && !preview.existingAccounts.length && !preview.emailChanges.length && !preview.roleChanges.length && !preview.deactivationCandidates.length && !preview.duplicateEmails.length && <p className="directory-preview-empty">No account or role differences found.</p>}
      </section>}
      {review.length > 0 && <div className="directory-email-review" role="status"><p>These managed accounts were skipped because their directory email changed. Review the identity and address before applying any changes.</p><ul>{review.map((account) => <li key={account.userId}>{account.currentEmail} → {account.directoryEmail} <button type="button" className="quiet-button" disabled={busy} onClick={() => void approve(account)}>Review and update email</button></li>)}</ul></div>}
    </div>
  </details>;
}
