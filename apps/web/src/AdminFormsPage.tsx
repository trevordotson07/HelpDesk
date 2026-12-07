import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, Check, FileText, Plus, Save, ShieldCheck, Trash2 } from "lucide-react";
import type { TicketFormCategory, TicketFormField, TicketFormFieldType, TicketFormTeam } from "./ticket-forms.js";
import { createRandomId } from "./random-id.js";

type AdminFormsData = { categories: TicketFormCategory[]; teams: TicketFormTeam[] };

export function AdminFormsPage() {
  const [data, setData] = useState<AdminFormsData | null>(null);
  const [selectedKey, setSelectedKey] = useState("");
  const [draft, setDraft] = useState<TicketFormCategory | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryTeamId, setNewCategoryTeamId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError("");
    fetchForms().then((result) => {
      if (!active) return;
      setData(result);
      setSelectedKey(result.categories[0]?.key ?? "");
      setNewCategoryTeamId(result.teams[0]?.id ?? "");
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Forms and categories could not be loaded.");
    }).finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [reloadCount]);

  const selected = useMemo(() => data?.categories.find((category) => category.key === selectedKey) ?? null, [data, selectedKey]);

  useEffect(() => {
    setDraft(selected ? cloneCategory(selected) : null);
  }, [selected]);

  async function reload(selectKey?: string) {
    const next = await fetchForms();
    setData(next);
    const nextKey = selectKey && next.categories.some((category) => category.key === selectKey)
      ? selectKey
      : next.categories[0]?.key ?? "";
    setSelectedKey(nextKey);
  }

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newCategoryTeamId) {
      setError("Add an active team before creating a category.");
      return;
    }
    setError("");
    setMessage("");
    setIsCreating(true);
    try {
      const response = await fetch("/api/admin/forms/categories", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newCategoryName, description: "", defaultTeamId: newCategoryTeamId }),
      });
      const payload = await response.json().catch(() => null) as { category?: TicketFormCategory; message?: string | string[] } | null;
      if (!response.ok || !payload?.category) throw new Error(readMessage(payload?.message, "Category could not be created."));
      setNewCategoryName("");
      await reload(payload.category.key);
      setMessage("Category created. Add its request fields, then save the form.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Category could not be created.");
    } finally {
      setIsCreating(false);
    }
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setError("");
    setMessage("");
    setIsSaving(true);
    try {
      const response = await fetch(`/api/admin/forms/categories/${encodeURIComponent(draft.key)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: draft.name,
          description: draft.description,
          defaultTeamId: draft.defaultTeamId,
          isActive: draft.isActive,
          sortOrder: draft.sortOrder,
          fields: draft.fields,
        }),
      });
      const payload = await response.json().catch(() => null) as { category?: TicketFormCategory; message?: string | string[] } | null;
      if (!response.ok || !payload?.category) throw new Error(readMessage(payload?.message, "Form changes could not be saved."));
      await reload(payload.category.key);
      setMessage("Form and category settings saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Form changes could not be saved.");
    } finally {
      setIsSaving(false);
    }
  }

  function updateDraft(update: Partial<TicketFormCategory>) {
    setDraft((current) => current ? { ...current, ...update } : current);
    setMessage("");
  }

  function updateField(index: number, update: Partial<TicketFormField>) {
    setDraft((current) => {
      if (!current) return current;
      const fields = current.fields.map((field, fieldIndex) => fieldIndex === index ? { ...field, ...update } : field);
      return { ...current, fields: clearInvalidVisibilityRules(fields) };
    });
    setMessage("");
  }

  function addField() {
    if (!draft || draft.fields.length >= 20) return;
    const key = `custom_field_${createRandomId().replaceAll("-", "").slice(0, 8)}`;
    updateDraft({ fields: [...draft.fields, { key, label: "New request field", type: "text", required: false }] });
  }

  function removeField(index: number) {
    if (!draft) return;
    updateDraft({ fields: clearInvalidVisibilityRules(draft.fields.filter((_, fieldIndex) => fieldIndex !== index)) });
  }

  if (isLoading) return <div className="admin-forms-page"><div className="panel forms-loading" role="status">Loading categories and forms…</div></div>;

  return <div className="admin-forms-page">
    <div className="page-heading-row settings-page-heading">
      <div><span className="settings-eyebrow">ORGANIZATION</span><h1>Forms &amp; categories</h1><p className="page-description">Customize the request choices and the information each form collects.</p></div>
    </div>

    {error && data && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
    {message && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{message}</div>}
    {!data && <div className="settings-alert settings-alert-error load-error-state" role="alert">
      <AlertCircle size={15} aria-hidden="true" />
      <span>{error || "Forms could not be loaded."}</span>
      <button type="button" className="quiet-button" onClick={() => { setIsLoading(true); setReloadCount((count) => count + 1); }}>Try again</button>
    </div>}

    {data && <div className="forms-admin-layout">
      <aside className="panel forms-category-panel" aria-label="Ticket categories">
        <div className="panel-heading forms-category-heading"><div><h2>Categories</h2><p>Choose a form to configure.</p></div><span className="forms-count">{data.categories.length}</span></div>
        <div className="forms-category-list">
          {data.categories.map((category) => <button
            type="button"
            key={category.key}
            className={"forms-category-button " + (selectedKey === category.key ? "forms-category-selected" : "")}
            onClick={() => { setError(""); setMessage(""); setSelectedKey(category.key); }}
          >
            <span className="forms-category-icon"><FileText size={15} /></span>
            <span className="forms-category-copy"><strong>{category.name}</strong><small>{category.isActive ? category.teamName : "Inactive category"}</small></span>
            {!category.isActive && <span className="forms-inactive-pill">Off</span>}
          </button>)}
        </div>
        <form className="forms-add-category" onSubmit={(event) => void createCategory(event)}>
          <label className="form-field"><span>New category</span><input required maxLength={80} value={newCategoryName} onChange={(event) => setNewCategoryName(event.target.value)} placeholder="e.g. Account access" /></label>
          <label className="form-field"><span>Default team</span><select required value={newCategoryTeamId} onChange={(event) => setNewCategoryTeamId(event.target.value)}>
            {data.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select></label>
          <button className="quiet-button forms-create-button" type="submit" disabled={isCreating || data.teams.length === 0}><Plus size={14} />{isCreating ? "Creating…" : "Add category"}</button>
        </form>
      </aside>

      {draft ? <form className="panel forms-editor-panel" onSubmit={(event) => void saveCategory(event)}>
        <div className="panel-heading forms-editor-heading">
          <div><span className="settings-eyebrow">REQUEST FORM</span><h2>{draft.name}</h2><p>Category key <code>{draft.key}</code> stays stable for existing tickets.</p></div>
          <span className={"settings-status " + (draft.isActive ? "settings-status-ready" : "settings-status-off")}>{draft.isActive ? "Active" : "Inactive"}</span>
        </div>

        <div className="forms-category-fields">
          <label className="form-field"><span>Category name <b>*</b></span><input required maxLength={80} value={draft.name} onChange={(event) => updateDraft({ name: event.target.value })} /></label>
          <label className="form-field"><span>Requester description</span><input maxLength={250} value={draft.description} onChange={(event) => updateDraft({ description: event.target.value })} placeholder="A short explanation shown when someone chooses this category." /></label>
          <label className="form-field"><span>Route new requests to <b>*</b></span><select required value={draft.defaultTeamId} onChange={(event) => updateDraft({ defaultTeamId: event.target.value })}>
            {data.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select><small>Agents on this team receive the request in their shared queue.</small></label>
          <label className="forms-active-row"><span><strong>Available to requesters</strong><small>Inactive categories stay attached to existing tickets.</small></span><input type="checkbox" checked={draft.isActive} onChange={(event) => updateDraft({ isActive: event.target.checked })} aria-label="Available to requesters" /></label>
        </div>

        <div className="forms-fields-heading"><div><h3>Request fields</h3><p>Title, details, priority, and attachments are included on every request.</p></div><button type="button" className="quiet-button" onClick={addField} disabled={draft.fields.length >= 20}><Plus size={14} />Add field</button></div>
        <div className="forms-field-list">
          {draft.fields.length === 0 && <div className="forms-empty-fields">No extra fields. Requesters will use the standard title and details fields.</div>}
          {draft.fields.map((field, index) => {
            const priorSelectFields = draft.fields.slice(0, index).filter((candidate) => candidate.type === "select" && Boolean(candidate.options?.length));
            const visibilityParent = priorSelectFields.find((candidate) => candidate.key === field.visibleWhen?.fieldKey);
            return <section className="forms-field-card" key={field.key}>
              <div className="forms-field-card-heading"><span>FIELD {String(index + 1).padStart(2, "0")} <code>{field.key}</code></span><button type="button" className="forms-delete-field" aria-label={`Remove ${field.label}`} onClick={() => removeField(index)}><Trash2 size={14} /></button></div>
              <div className="forms-field-grid">
              <label className="form-field"><span>Label <b>*</b></span><input required maxLength={80} value={field.label} onChange={(event) => updateField(index, { label: event.target.value })} /></label>
              <label className="form-field"><span>Field type</span><select value={field.type} onChange={(event) => updateField(index, { type: event.target.value as TicketFormFieldType, options: event.target.value === "select" ? field.options?.length ? field.options : ["Option 1", "Option 2"] : undefined, maxLength: event.target.value === "text" || event.target.value === "textarea" ? field.maxLength : undefined, min: event.target.value === "number" ? field.min : undefined, max: event.target.value === "number" ? field.max : undefined })}>
                <option value="text">Short text</option><option value="textarea">Long text</option><option value="number">Number</option><option value="date">Date</option><option value="select">Dropdown</option>
              </select></label>
              {field.type === "select" ? <label className="form-field forms-options-field"><span>Choices <b>*</b></span><textarea rows={3} value={(field.options ?? []).join("\n")} onChange={(event) => updateField(index, { options: event.target.value.split("\n").map((option) => option.trim()).filter(Boolean) })} placeholder={"Laptop\nMonitor\nKeyboard"} /><small>Enter one choice per line.</small></label> : field.type === "number" ? <div className="forms-range-fields">
                <label className="form-field"><span>Minimum</span><input type="number" value={field.min ?? ""} onChange={(event) => updateField(index, { min: event.target.value === "" ? undefined : event.target.valueAsNumber })} /></label>
                <label className="form-field"><span>Maximum</span><input type="number" value={field.max ?? ""} onChange={(event) => updateField(index, { max: event.target.value === "" ? undefined : event.target.valueAsNumber })} /></label>
              </div> : (field.type === "text" || field.type === "textarea") ? <label className="form-field"><span>Maximum length</span><input type="number" min={1} max={10000} value={field.maxLength ?? ""} onChange={(event) => updateField(index, { maxLength: event.target.value === "" ? undefined : event.target.valueAsNumber })} /></label> : <div />}
              <label className="form-field"><span>Helper text</span><input maxLength={300} value={field.helpText ?? ""} onChange={(event) => updateField(index, { helpText: event.target.value || undefined })} placeholder="Optional guidance for the requester" /></label>
              {priorSelectFields.length > 0 && <div className="forms-visibility-rule">
                <label className="form-field"><span>Show when</span><select value={field.visibleWhen?.fieldKey ?? ""} onChange={(event) => {
                  const parent = priorSelectFields.find((candidate) => candidate.key === event.target.value);
                  updateField(index, { visibleWhen: parent ? { fieldKey: parent.key, equals: parent.options?.[0] ?? "" } : undefined });
                }}>
                  <option value="">Always visible</option>
                  {priorSelectFields.map((candidate) => <option key={candidate.key} value={candidate.key}>{candidate.label}</option>)}
                </select></label>
                {field.visibleWhen && visibilityParent && <label className="form-field"><span>When choice is</span><select value={field.visibleWhen.equals} onChange={(event) => updateField(index, { visibleWhen: { fieldKey: visibilityParent.key, equals: event.target.value } })}>
                  {(visibilityParent.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
                </select></label>}
                <small>Hidden fields are not required or saved.</small>
              </div>}
              <label className="forms-required-row"><span><strong>Required</strong><small>{field.visibleWhen ? "Required when shown." : "Requesters must fill this in to submit."}</small></span><input type="checkbox" checked={field.required} onChange={(event) => updateField(index, { required: event.target.checked })} aria-label={`${field.label} is required`} /></label>
              </div>
            </section>;
          })}
        </div>

        <div className="forms-save-row"><span><ShieldCheck size={14} /> Changes apply to new and edited tickets.</span><button className="primary-button" type="submit" disabled={isSaving || data.teams.length === 0}><Save size={14} />{isSaving ? "Saving…" : "Save form"}</button></div>
      </form> : <div className="panel forms-editor-panel forms-no-category">Create a category to begin configuring a request form.</div>}
    </div>}
  </div>;
}

function cloneCategory(category: TicketFormCategory): TicketFormCategory {
  return { ...category, fields: category.fields.map((field) => ({ ...field, options: field.options ? [...field.options] : undefined, visibleWhen: field.visibleWhen ? { ...field.visibleWhen } : undefined })) };
}

function clearInvalidVisibilityRules(fields: TicketFormField[]): TicketFormField[] {
  const priorFields = new Map<string, TicketFormField>();
  return fields.map((field) => {
    const parent = field.visibleWhen ? priorFields.get(field.visibleWhen.fieldKey) : undefined;
    const ruleIsValid = !field.visibleWhen || (parent?.type === "select" && parent.options?.includes(field.visibleWhen.equals));
    const next = ruleIsValid ? field : { ...field, visibleWhen: undefined };
    priorFields.set(next.key, next);
    return next;
  });
}

async function fetchForms(): Promise<AdminFormsData> {
  const response = await fetch("/api/admin/forms", { credentials: "same-origin" });
  const payload = await response.json().catch(() => null) as AdminFormsData & { message?: string | string[] } | null;
  if (!response.ok || !payload) throw new Error(readMessage(payload?.message, "Forms and categories could not be loaded."));
  return payload;
}

function readMessage(message: string | string[] | undefined, fallback: string): string {
  return Array.isArray(message) ? message.join(" ") : message || fallback;
}
