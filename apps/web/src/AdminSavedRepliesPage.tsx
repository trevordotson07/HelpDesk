import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, Check, MessageSquareText, Plus, Save, Send, ShieldCheck, Trash2, X } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";
import { AdminSummaryTiles } from "./AdminSummaryTiles.js";

type SavedReply = {
  id: string;
  name: string;
  body: string;
  visibility: "public" | "internal";
  scope: "organization" | "personal";
  createdAt: string;
  updatedAt: string;
};
type Visibility = SavedReply["visibility"];

function readMessage(value: unknown, fallback: string): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value.join(" ");
  return fallback;
}

async function loadSavedReplies(): Promise<SavedReply[]> {
  const response = await fetch("/api/saved-replies", { credentials: "same-origin" });
  const payload = await response.json().catch(() => null) as { replies?: SavedReply[]; message?: unknown } | null;
  if (!response.ok || !payload || !Array.isArray(payload.replies)) {
    throw new Error(readMessage(payload?.message, "Saved replies could not be loaded."));
  }
  return payload.replies;
}

export function AdminSavedRepliesPage({ personal = false, canUseInternal = true }: { personal?: boolean; canUseInternal?: boolean } = {}) {
  const [replies, setReplies] = useState<SavedReply[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadCount, setReloadCount] = useState(0);
  const [newName, setNewName] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newVisibility, setNewVisibility] = useState<Visibility>("public");
  const [isCreating, setIsCreating] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const scope = personal ? "personal" : "organization";
  const endpoint = personal ? "/api/saved-replies/mine" : "/api/saved-replies";

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError("");
    loadSavedReplies().then((items) => { if (active) setReplies(items); })
      .catch((reason: unknown) => { if (active) setLoadError(reason instanceof Error ? reason.message : "Saved replies could not be loaded."); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [reloadCount]);

  async function createReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setMessage(""); setIsCreating(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName, body: newBody, visibility: newVisibility }),
      });
      const payload = await response.json().catch(() => null) as { reply?: SavedReply; message?: unknown } | null;
      if (!response.ok || !payload?.reply) throw new Error(readMessage(payload?.message, "The saved reply could not be created."));
      setReplies((current) => [...current.filter((item) => item.id !== payload.reply!.id), payload.reply!].sort((left, right) => left.name.localeCompare(right.name)));
      setNewName(""); setNewBody(""); setNewVisibility("public");
      setShowCreateForm(false);
      setMessage(personal ? "Saved reply added to your library." : "Saved reply added to the organization library.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The saved reply could not be created.");
    } finally { setIsCreating(false); }
  }

  async function updateReply(reply: SavedReply, draft: { name: string; body: string; visibility: Visibility }) {
    setError(""); setMessage("");
    try {
      const path = personal ? "/api/saved-replies/mine/" : "/api/saved-replies/";
      const response = await fetch(`${path}${encodeURIComponent(reply.id)}`, {
        method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      const payload = await response.json().catch(() => null) as { reply?: SavedReply; message?: unknown } | null;
      if (!response.ok || !payload?.reply) throw new Error(readMessage(payload?.message, "The saved reply could not be updated."));
      setReplies((current) => current.map((item) => item.id === reply.id ? payload.reply! : item).sort((left, right) => left.name.localeCompare(right.name)));
      setMessage(`${draft.name} updated.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The saved reply could not be updated.");
    }
  }

  async function deleteReply(reply: SavedReply) {
    setError(""); setMessage("");
    try {
      const path = personal ? "/api/saved-replies/mine/" : "/api/saved-replies/";
      const response = await fetch(`${path}${encodeURIComponent(reply.id)}`, { method: "DELETE", credentials: "same-origin" });
      const payload = await response.json().catch(() => null) as { message?: unknown } | null;
      if (!response.ok) throw new Error(readMessage(payload?.message, "The saved reply could not be deleted."));
      setReplies((current) => current.filter((item) => item.id !== reply.id));
      setMessage(`${reply.name} removed from ${personal ? "your library" : "the organization library"}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The saved reply could not be deleted.");
    }
  }

  const visibleReplies = replies.filter((reply) => reply.scope === scope);
  const libraryName = personal ? "Personal library" : "Organization library";

  return <div className="admin-saved-replies-page">
    <div className="page-heading-row teams-page-heading">
      <div><h1>{personal ? "My saved replies" : "Saved replies"}</h1><p className="page-description">{personal ? "Keep your own common updates ready to add to ticket replies." : "Keep organization-wide updates consistent across your support team."}</p></div>
      <button type="button" className="primary-button people-add-button" onClick={() => { setShowCreateForm(true); setError(""); setMessage(""); }}><Plus size={15} />Add reply</button>
    </div>
    {error && !showCreateForm && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
    {message && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{message}</div>}

    {showCreateForm && <AdminCreateModal title="Add a saved reply" description={personal ? "Only you can see and manage these messages." : "Agents and administrators can use these shared messages."} eyebrow={personal ? "PERSONAL" : "ORGANIZATION"} onClose={() => setShowCreateForm(false)} busy={isCreating}>
      <form className="admin-create-form saved-reply-create" onSubmit={(event) => void createReply(event)}>
        {error && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
        <label className="form-field"><span>Reply name <b>*</b></span><input autoFocus required maxLength={80} value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="e.g. Request received" /></label>
        <label className="form-field"><span>Message <b>*</b></span><textarea required rows={4} maxLength={10_000} value={newBody} onChange={(event) => setNewBody(event.target.value)} placeholder="Write the response you use often." /></label>
        <label className="form-field"><span>Use as</span><select value={newVisibility} onChange={(event) => setNewVisibility(event.target.value as Visibility)}><option value="public">Public reply</option>{canUseInternal && <option value="internal">Internal note</option>}</select></label>
        <small>Placeholders: {"{{requester_name}}, {{ticket_number}}, {{ticket_title}}, {{team_name}}."}</small>
        <div className="saved-reply-create-footer"><span>Up to 10,000 characters</span><button className="primary-button" type="submit" disabled={isCreating || !newName.trim() || !newBody.trim()}><Plus size={14} />{isCreating ? "Adding…" : "Add reply"}</button></div>
      </form>
    </AdminCreateModal>}

    <AdminSummaryTiles label="Saved reply summary" metrics={[
      { label: "Saved replies", value: isLoading ? "…" : visibleReplies.length, icon: <MessageSquareText size={15} /> },
      { label: "Public replies", value: isLoading ? "…" : visibleReplies.filter((reply) => reply.visibility === "public").length, icon: <Send size={15} />, tone: "blue" },
      { label: "Internal notes", value: isLoading ? "…" : visibleReplies.filter((reply) => reply.visibility === "internal").length, icon: <ShieldCheck size={15} />, tone: "violet" },
    ]} />

    <section className="panel saved-reply-directory" aria-labelledby="saved-replies-title">
      <div className="panel-heading teams-directory-heading"><div><h2 id="saved-replies-title">{libraryName}</h2><p>{isLoading ? "Loading saved responses…" : loadError ? "Saved responses could not be loaded" : `${visibleReplies.length} saved response${visibleReplies.length === 1 ? "" : "s"}`} · {personal ? "private to your account" : "available to staff immediately"}</p></div></div>
      {isLoading ? <div className="forms-loading" role="status">Loading saved replies…</div> : loadError ? <div className="settings-alert settings-alert-error load-error-state" role="alert">
        <AlertCircle size={15} aria-hidden="true" />
        <span>{loadError}</span>
        <button type="button" className="quiet-button" onClick={() => { setIsLoading(true); setReloadCount((count) => count + 1); }}>Try again</button>
      </div> : visibleReplies.length ? <div className="saved-replies-list">
        {visibleReplies.map((reply) => <SavedReplyEditor key={reply.id} reply={reply} canUseInternal={canUseInternal} onSave={(draft) => void updateReply(reply, draft)} onDelete={() => void deleteReply(reply)} />)}
      </div> : <div className="saved-replies-empty" role="status">
        <span className="saved-replies-empty-icon" aria-hidden="true"><MessageSquareText size={18} /></span>
        <strong>No saved replies yet</strong>
        <p>{personal ? "Add a response above to keep your common updates ready for your own tickets." : "Add a response above to give your support team a consistent starting point."}</p>
      </div>}
    </section>
  </div>;
}

function SavedReplyEditor({ reply, canUseInternal, onSave, onDelete }: {
  reply: SavedReply;
  canUseInternal: boolean;
  onSave: (draft: { name: string; body: string; visibility: Visibility }) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(reply.name);
  const [body, setBody] = useState(reply.body);
  const [visibility, setVisibility] = useState<Visibility>(reply.visibility);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  useEffect(() => { setName(reply.name); setBody(reply.body); setVisibility(reply.visibility); }, [reply.name, reply.body, reply.visibility]);
  const isDirty = name.trim() !== reply.name || body.trim() !== reply.body || visibility !== reply.visibility;

  return <details className="saved-reply-card">
    <summary className="saved-reply-card-heading"><div><strong>{reply.name}</strong><span>{reply.visibility === "internal" ? "Internal note" : "Public reply"} · Updated {new Date(reply.updatedAt).toLocaleDateString()}</span></div><MessageSquareText size={15} /></summary>
    <form className="saved-reply-card-form" onSubmit={(event) => {
    event.preventDefault();
    onSave({ name: name.trim(), body: body.trim(), visibility });
  }}>
    <div className="saved-reply-edit-fields">
      <label className="form-field"><span>Reply name</span><input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="form-field"><span>Message</span><textarea required rows={3} maxLength={10_000} value={body} onChange={(event) => setBody(event.target.value)} /></label>
      <label className="form-field"><span>Use as</span><select value={visibility} onChange={(event) => setVisibility(event.target.value as Visibility)}><option value="public">Public reply</option>{canUseInternal && <option value="internal">Internal note</option>}</select></label>
    </div>
    <div className="saved-reply-card-footer">
      <span>Agents can edit before sending.</span>
      <div>{isConfirmingDelete ? <><span className="saved-reply-confirm-label">Remove this reply?</span><button type="button" className="quiet-button" onClick={() => setIsConfirmingDelete(false)}><X size={13} />Keep it</button><button type="button" className="quiet-button saved-reply-delete-confirm" onClick={onDelete}><Trash2 size={13} />Remove</button></> : <button type="button" className="quiet-button saved-reply-delete" onClick={() => setIsConfirmingDelete(true)}><Trash2 size={13} />Remove</button>}
        <button className="primary-button" type="submit" disabled={!isDirty || !name.trim() || !body.trim()}><Save size={13} />Save changes</button></div>
    </div>
    </form>
  </details>;
}
