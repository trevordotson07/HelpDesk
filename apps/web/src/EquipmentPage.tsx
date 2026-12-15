import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, ClipboardList, Package, Plus, RotateCcw, Trash2, Wrench } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";
import { AdminSummaryTiles } from "./AdminSummaryTiles.js";
import { FormFieldInputs } from "./FormFieldInputs.js";
import { defaultTicketFormCategories, ticketFieldValuesToPayload, type TicketFormField } from "./ticket-forms.js";

type Item = { id: string; name: string; description: string; price: string; available: boolean; available_assets: number; approval_required: boolean; approval_minimum: string; approver_ids: string[]; approval_requester_ids: string[]; options: string[]; request_category_key: string; request_category_name?: string };
type Person = { id: string; display_name: string };
type FormCategory = { key: string; name: string; isActive: boolean; fields: TicketFormField[] };
type Request = { id: string; name: string; requester_id: string; requester_name: string; status: string; justification: string; decision_note: string; selected_option: string; ticket_id: string | null; ticket_number: string | null; ticket_custom_fields: Record<string, unknown> | null; ticket_attachments: { id: string; name: string; contentType: string; sizeBytes: number }[]; approver_ids: string[]; can_fulfill: boolean };
type Asset = { id: string; catalog_item_id: string; asset_tag: string | null; serial_number: string | null; purchase_date: string | null; warranty_expires: string | null; status: "available" | "assigned" | "repair" | "retired"; assigned_user_id: string | null; assigned_at: string | null; notes: string; item_name: string; assigned_name: string | null };
type EquipmentData = { catalog: Item[]; requests: Request[]; approvers: Person[]; assets: Asset[] };

const emptyData: EquipmentData = { catalog: [], requests: [], approvers: [], assets: [] };
function formatDate(value: string | null): string {
  if (!value) return "Not recorded";
  const datePart = value.slice(0, 10);
  const date = new Date(`${datePart}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleDateString();
}

function PersonDropdownGroup({ title, people, values, onChange }: { title: string; people: Person[]; values: string[]; onChange: (next: string[]) => void }) {
  return <fieldset className="equipment-person-picker">
    <legend>{title}</legend>
    {values.map((value, index) => {
      const usedByOtherRow = new Set(values.filter((_, row) => row !== index && values[row]));
      return <div className="equipment-person-row" key={`${title}-${index}`}>
        <select aria-label={`${title}, person ${index + 1}`} value={value} onChange={(event) => onChange(values.map((current, row) => row === index ? event.target.value : current))}>
          <option value="">Choose a person</option>
          {people.filter((person) => person.id === value || !usedByOtherRow.has(person.id)).map((person) => <option value={person.id} key={person.id}>{person.display_name}</option>)}
        </select>
        {index === values.length - 1 && <button type="button" className="secondary-button equipment-person-add" aria-label={`Add another ${title.toLowerCase()} selector`} disabled={people.length === 0 || values.filter(Boolean).length >= people.length} onClick={() => onChange([...values, ""])}><Plus size={15} /></button>}
        {values.length > 1 && <button type="button" className="quiet-button equipment-person-remove" aria-label={`Remove ${title.toLowerCase()} selector ${index + 1}`} onClick={() => onChange(values.filter((_, row) => row !== index))}><Trash2 size={15} /></button>}
      </div>;
    })}
    {title.startsWith("Require approval") && <small>Leave everyone blank to require approval from all requesters.</small>}
  </fieldset>;
}

export function EquipmentPage({ userId, isAdmin, canFulfill, canRequest }: { userId: string; isAdmin: boolean; canFulfill: boolean; canRequest: boolean }) {
  const defaultFields = defaultTicketFormCategories.find((category) => category.key === "equipment_request")?.fields ?? [];
  const [section,setSection]=useState<"catalog"|"inventory"|"requests">("catalog");
  const [search,setSearch]=useState("");
  const [statusFilter,setStatusFilter]=useState("");
  const [fields, setFields] = useState<TicketFormField[]>(defaultFields);
  const [formCategories, setFormCategories] = useState<FormCategory[]>([{ key: "equipment_request", name: "Equipment request", isActive: true, fields: defaultFields }]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fallbackReason, setFallbackReason] = useState("");
  const [selectedOption, setSelectedOption] = useState("");
  const [data, setData] = useState<EquipmentData>(emptyData);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [create, setCreate] = useState(false);
  const [createAsset, setCreateAsset] = useState(false);
  const [requestItem, setRequestItem] = useState<Item | null>(null);
  const [assetAssignee, setAssetAssignee] = useState<Record<string, string>>({});
  const [requesterRows, setRequesterRows] = useState<string[]>([""]);
  const [approverRows, setApproverRows] = useState<string[]>([""]);
  const [otherOption, setOtherOption] = useState("");
  const [reviewDetails, setReviewDetails] = useState<Record<string, { comments: { author_name: string; body: string; created_at: string }[] }>>({});

  const businessReasonField = fields.find((field) => field.key === "businessReason");
  const requestPayload = useMemo(() => ticketFieldValuesToPayload(fields, values), [fields, values]);

  async function load() {
    const response = await fetch("/api/equipment", { credentials: "same-origin" });
    if (!response.ok) throw new Error("Unable to load equipment.");
    setData(await response.json() as EquipmentData);
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/forms", { credentials: "same-origin" })
      .then(async (response) => response.ok ? response.json() : null)
      .then((result) => {
        if (cancelled) return;
        const configuredCategories = (result?.categories ?? []).filter((category: FormCategory) => category.isActive !== false);
        if (configuredCategories.length) setFormCategories(configuredCategories as FormCategory[]);
        const configured = configuredCategories.find((category: FormCategory) => category.key === "equipment_request")?.fields;
        if (Array.isArray(configured)) setFields(configured as TicketFormField[]);
      })
      .catch(() => undefined);
    void load().catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Unable to load equipment."); });
    return () => { cancelled = true; };
  }, []);

  async function save(path: string, method: string, body: unknown, afterSave?: () => void) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/equipment" + path, { method, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { message?: string | string[] } | null;
        const message = Array.isArray(result?.message) ? result.message.join(" ") : result?.message;
        throw new Error(message || "Unable to save.");
      }
      await load();
      setCreate(false);
      setCreateAsset(false);
      afterSave?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save.");
    } finally {
      setBusy(false);
    }
  }

  function openRequest(item: Item) {
    const requestFields = formCategories.find((category) => category.key === item.request_category_key)?.fields ?? defaultFields;
    setFields(requestFields);
    setValues({ itemName: item.name });
    setFallbackReason("");
    setSelectedOption("");
    setOtherOption("");
    setError("");
    setRequestItem(item);
  }

  function submitRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requestItem || busy) return;
    const justification = String(requestPayload.businessReason ?? fallbackReason).trim();
    if (!justification) {
      setError("Add a business reason for this request.");
      return;
    }
    const customFields = { ...requestPayload };
    if (fields.some((field) => field.key === "itemName")) customFields.itemName = requestItem.name;
    if (fields.some((field) => field.key === "businessReason")) customFields.businessReason = justification;
    const isOther = requestItem.id === "__other__";
    void save(isOther ? "/requests/other" : "/requests", "POST", isOther
      ? { justification, customFields }
      : { itemId: requestItem.id, option: selectedOption, otherOption, justification, customFields }, () => {
      setRequestItem(null);
      setValues({});
    });
  }

  function openOtherRequest() {
    const fallbackCategory = formCategories.find((category) => category.key === "equipment_request");
    const otherItem: Item = { id: "__other__", name: "Other equipment", description: "Describe equipment that is not listed in the catalog.", price: "0", available: true, available_assets: 0, approval_required: true, approval_minimum: "0", approver_ids: [], approval_requester_ids: [], options: [], request_category_key: fallbackCategory?.key ?? "equipment_request" };
    openRequest(otherItem);
  }

  async function openApprovalReview(request: Request) {
    if (request.status !== "pending" || !request.approver_ids.includes(userId) || reviewDetails[request.id]) return;
    try {
      const response = await fetch(`/api/equipment/requests/${request.id}/review`, { credentials: "same-origin" });
      if (!response.ok) throw new Error("Approval details could not be loaded.");
      const details = await response.json() as { comments: { author_name: string; body: string; created_at: string }[] };
      setReviewDetails((current) => ({ ...current, [request.id]: details }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Approval details could not be loaded."); }
  }

  return <div className="admin-page equipment-page">
    <header className="page-heading">
      <div><h1>Equipment requests</h1><p>Request equipment and follow approval, ordering, setup, and delivery.</p></div>
      {isAdmin && <button type="button" className="primary-button" onClick={() => { setRequesterRows([""]); setApproverRows([""]); setCreate(true); }}><Package size={16} />Add equipment</button>}
    </header>
    {error && <p role="alert" className="settings-alert settings-alert-error">{error}</p>}

    {create && <AdminCreateModal title="Add equipment" description="Define equipment and its approval rules." onClose={() => setCreate(false)} busy={busy}>
      <form className="admin-create-form" onSubmit={(event) => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void save("/catalog", "POST", { name: form.get("name"), description: form.get("description"), price: form.get("price"), requestCategoryKey: form.get("requestCategoryKey"), approvalRequired: form.get("approval") === "on", approvalMinimum: form.get("minimum"), approverIds: approverRows.filter(Boolean), approvalRequesterIds: requesterRows.filter(Boolean), options: String(form.get("options") || "").split("\n").map((value) => value.trim()).filter(Boolean) });
      }}>
        <label>Name<input autoFocus name="name" required maxLength={100} /></label>
        <label>Description<textarea name="description" maxLength={2000} /></label>
        <label>Estimated unit price<input name="price" type="number" min="0" step="0.01" defaultValue="0" /></label>
        <label>Requester form<select required name="requestCategoryKey" defaultValue={formCategories.find((category) => category.key === "equipment_request")?.key ?? formCategories[0]?.key ?? "equipment_request"}>{formCategories.map((category) => <option key={category.key} value={category.key}>{category.name}</option>)}</select><small>Requesters will see the custom fields configured for this form.</small></label>
        <label>Options (one per line, optional)<textarea name="options" maxLength={3030} /></label>
        <label className="equipment-check"><input name="approval" type="checkbox" defaultChecked />Requires administrator approval</label>
        <label>Approval required at or above<input name="minimum" type="number" min="0" step="0.01" defaultValue="0" /></label>
        <PersonDropdownGroup title="Require approval for selected people" people={data.approvers} values={requesterRows} onChange={setRequesterRows} />
        <PersonDropdownGroup title="Approvers (administrators can always approve)" people={data.approvers} values={approverRows} onChange={setApproverRows} />
        <div className="form-actions"><button className="primary-button" disabled={busy}>Save equipment</button><button type="button" className="secondary-button" onClick={() => setCreate(false)}>Cancel</button></div>
      </form>
    </AdminCreateModal>}

    {requestItem && <AdminCreateModal title={`Request ${requestItem.name}`} description={requestItem.description || "Tell the IT team what you need and why."} onClose={() => { if (!busy) setRequestItem(null); }} busy={busy}>
      <form className="admin-create-form equipment-request-form" onSubmit={submitRequest}>
        {requestItem.id !== "__other__" && <label className="form-field"><span>Equipment option</span><select required value={selectedOption} onChange={(event) => setSelectedOption(event.target.value)}><option value="">Choose an option</option>{requestItem.options.filter((option) => option.toLowerCase() !== "other").map((option) => <option key={option} value={option}>{option}</option>)}<option value="Other">Other</option></select></label>}
        {requestItem.id !== "__other__" && selectedOption === "Other" && <label className="form-field"><span>Describe the option *</span><input required maxLength={100} value={otherOption} onChange={(event) => setOtherOption(event.target.value)} placeholder="For example, a different size or configuration" /></label>}
        <FormFieldInputs fields={fields} values={values} hiddenKeys={["itemName"]} onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))} />
        {!businessReasonField && <label className="form-field"><span>Business reason *</span><textarea required maxLength={4000} rows={4} value={fallbackReason} onChange={(event) => setFallbackReason(event.target.value)} /></label>}
        <p className="equipment-form-hint">This request will be routed to the equipment support team. You can follow its progress in My requests.</p>
        <div className="form-actions"><button className="primary-button" disabled={busy}>{busy ? "Submitting…" : "Submit request"}</button><button type="button" className="secondary-button" disabled={busy} onClick={() => setRequestItem(null)}>Cancel</button></div>
      </form>
    </AdminCreateModal>}

    {createAsset && <AdminCreateModal title="Add tracked equipment" description="Add a specific device to the inventory. Add a serial number or asset tag so it can be identified later." onClose={() => setCreateAsset(false)} busy={busy}>
      <form className="admin-create-form" onSubmit={(event) => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void save("/assets", "POST", { catalogItemId: form.get("catalogItemId"), assetTag: form.get("assetTag"), serialNumber: form.get("serialNumber"), purchaseDate: form.get("purchaseDate"), warrantyExpires: form.get("warrantyExpires"), notes: form.get("notes") });
      }}>
        <label>Equipment type<select required name="catalogItemId" defaultValue=""><option value="" disabled>Choose catalog equipment</option>{data.catalog.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div className="form-row"><label>Asset tag<input name="assetTag" maxLength={80} /></label><label>Serial number<input name="serialNumber" maxLength={120} /></label></div>
        <p className="equipment-form-hint">At least one identifier is required.</p>
        <div className="form-row"><label>Purchase date<input name="purchaseDate" type="date" /></label><label>Warranty expires<input name="warrantyExpires" type="date" /></label></div>
        <label>Notes<textarea name="notes" maxLength={2000} /></label>
        <div className="form-actions"><button className="primary-button" disabled={busy}>Add to inventory</button><button type="button" className="secondary-button" onClick={() => setCreateAsset(false)}>Cancel</button></div>
      </form>
    </AdminCreateModal>}

    <nav className="equipment-tabs" aria-label="Equipment sections">
      {([["catalog","Catalog"],...(isAdmin ? [["inventory","Inventory"]] : []),["requests","Requests"]] as Array<["catalog"|"inventory"|"requests",string]>).map(([key,label])=>
        <button type="button" key={key} aria-current={section===key?"page":undefined} onClick={()=>{setSection(key);setSearch("");setStatusFilter("");}}>{label}</button>)}
    </nav>
    {section!=="catalog" && <div className="equipment-filters"><label>Search {section}<input value={search} onChange={e=>setSearch(e.target.value)} placeholder={section==="inventory"?"Name, tag or serial":"Equipment or requester"}/></label>
      <label>Status<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">All statuses</option>
      {(section==="inventory"?["available","assigned","repair","retired"]:["pending","approved","declined","ordered","setup","delivered","confirmed"]).map(v=><option key={v} value={v}>{v}</option>)}</select></label></div>}
    <section className="panel equipment-catalog" hidden={section!=="catalog"}>
      <div className="equipment-section-heading"><div><h2>Available equipment</h2><p>Choose an item to start a request.</p></div><span className="equipment-count">{data.catalog.filter((item) => item.available).length} available</span></div>
      {data.catalog.filter((item) => item.available).length === 0 && <div className="equipment-inventory-empty"><Package size={20} /><strong>No catalog equipment is available</strong><p>{canRequest ? "You can request other equipment below, or ask an administrator to add a catalog item." : "Ask an administrator to add equipment to the catalog."}</p></div>}
      {(data.catalog.some((item) => item.available) || canRequest) && <div className="equipment-catalog-grid">{data.catalog.filter((item) => item.available).map((item) => <article className="equipment-catalog-card" key={item.id}>
          <span className="equipment-card-icon"><Package size={20} /></span><div className="equipment-catalog-copy"><h3>{item.name}</h3><p>{item.description || "Available through your IT team."}</p></div>
          {item.available_assets > 0 && <span className="equipment-stock">{item.available_assets} tracked {item.available_assets === 1 ? "item" : "items"} available</span>}
          {canRequest && <button type="button" className="primary-button" onClick={() => openRequest(item)}>Request equipment</button>}
        </article>)}{canRequest && <article className="equipment-catalog-card equipment-other-card">
          <span className="equipment-card-icon"><Package size={20} /></span><div className="equipment-catalog-copy"><h3>Other equipment</h3><p>Request something that is not listed in the equipment catalog.</p></div>
          <button type="button" className="primary-button" onClick={openOtherRequest}>Request other equipment</button>
        </article>}</div>}
    </section>

    {isAdmin && <section className="panel equipment-inventory" hidden={section!=="inventory"}>
      <div className="equipment-section-heading"><div><h2>Equipment inventory</h2><p>Track issued devices, availability, returns, and warranty dates.</p>{!data.catalog.length && <p className="equipment-inventory-prerequisite">Create an equipment type above before tracking individual devices.</p>}</div><button type="button" className="primary-button" disabled={!data.catalog.length} onClick={() => setCreateAsset(true)}><Package size={15} />Add tracked item</button></div>
      <AdminSummaryTiles label="Equipment inventory summary" metrics={[{ label: "Tracked items", value: data.assets.length, icon: <Package size={17} /> }, { label: "Available", value: data.assets.filter((asset) => asset.status === "available").length, icon: <CheckCircle2 size={17} />, tone: "blue" }, { label: "Assigned", value: data.assets.filter((asset) => asset.status === "assigned").length, icon: <ClipboardList size={17} />, tone: "violet" }]} />
      {data.assets.length>0 && !data.assets.some(a=>(!statusFilter||a.status===statusFilter)&&[a.item_name,a.asset_tag,a.serial_number,a.assigned_name].join(" ").toLowerCase().includes(search.toLowerCase())) && <p>No tracked items match these filters.</p>}
      {!data.assets.length ? <div className="equipment-inventory-empty"><Package size={18} /><strong>No tracked equipment yet</strong><p>Add individual devices to record asset tags, serial numbers, assignments, and warranties.</p></div> : <div className="equipment-asset-list">{data.assets.filter(asset=>(!statusFilter||asset.status===statusFilter)&&[asset.item_name,asset.asset_tag,asset.serial_number,asset.assigned_name].join(" ").toLowerCase().includes(search.toLowerCase())).map((asset) => <details className="equipment-asset-card" key={asset.id}>
        <summary><span className="equipment-card-icon"><Package size={18} /></span><span className="equipment-summary-copy"><strong>{asset.item_name}</strong><small>{asset.asset_tag ? `Tag ${asset.asset_tag}` : "No asset tag"}{asset.serial_number ? ` · Serial ${asset.serial_number}` : ""}</small></span><span className={`equipment-badge equipment-asset-${asset.status}`}>{asset.status === "repair" ? "In repair" : asset.status}</span><ChevronDown className="equipment-chevron" size={17} /></summary>
        <div className="equipment-asset-details"><dl><div><dt>Assigned to</dt><dd>{asset.assigned_name ?? "Not assigned"}</dd></div><div><dt>Purchased</dt><dd>{formatDate(asset.purchase_date)}</dd></div><div><dt>Warranty expires</dt><dd>{formatDate(asset.warranty_expires)}</dd></div>{asset.notes && <div><dt>Notes</dt><dd>{asset.notes}</dd></div>}</dl>
          <div className="equipment-asset-actions">{asset.status === "available" && <><label><span className="sr-only">Assign {asset.item_name}</span><select aria-label={`Assign ${asset.item_name}`} value={assetAssignee[asset.id] ?? ""} onChange={(event) => setAssetAssignee((current) => ({ ...current, [asset.id]: event.target.value }))}><option value="">Choose a person</option>{data.approvers.map((person) => <option key={person.id} value={person.id}>{person.display_name}</option>)}</select></label><button type="button" className="secondary-button" disabled={busy || !assetAssignee[asset.id]} onClick={() => void save(`/assets/${asset.id}/assign`, "POST", { userId: assetAssignee[asset.id] })}>Assign item</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void save(`/assets/${asset.id}/status`, "PATCH", { status: "repair" })}><Wrench size={14} />Mark in repair</button><button type="button" className="quiet-button" disabled={busy} onClick={() => void save(`/assets/${asset.id}/status`, "PATCH", { status: "retired" })}>Retire item</button></>}
            {asset.status === "assigned" && <button type="button" className="secondary-button" disabled={busy} onClick={() => void save(`/assets/${asset.id}/return`, "POST", {})}><RotateCcw size={14} />Record return</button>}
            {asset.status === "repair" && <><button type="button" className="secondary-button" disabled={busy} onClick={() => void save(`/assets/${asset.id}/status`, "PATCH", { status: "available" })}>Mark available</button><button type="button" className="quiet-button" disabled={busy} onClick={() => void save(`/assets/${asset.id}/status`, "PATCH", { status: "retired" })}>Retire item</button></>}
            {asset.status === "retired" && <span>This item is retired from active inventory.</span>}</div>
        </div>
      </details>)}</div>}
    </section>}

    <section className="panel equipment-requests" hidden={section!=="requests"}>
      <div className="equipment-section-heading"><div><h2>Requests</h2><p>Follow approvals and fulfillment steps.</p></div><span className="equipment-count">{data.requests.length}</span></div>
      {!data.requests.length && <p className="equipment-empty-copy">No equipment requests yet.</p>}
      {data.requests.length>0 && !data.requests.some(r=>(!statusFilter||r.status===statusFilter)&&[r.name,r.requester_name,r.ticket_number].join(" ").toLowerCase().includes(search.toLowerCase())) && <p>No requests match these filters.</p>}
      {data.requests.filter(request=>(!statusFilter||request.status===statusFilter)&&[request.name,request.requester_name,request.ticket_number].join(" ").toLowerCase().includes(search.toLowerCase())).map((request) => <details className="equipment-request-card" key={request.id} onToggle={(event) => { if (event.currentTarget.open) void openApprovalReview(request); }}>
        <summary><span className="equipment-card-icon"><ClipboardList size={20} /></span><span className="equipment-summary-copy"><strong>{request.name}</strong><small>{request.requester_name}</small></span><span className="equipment-badge">{request.status.replaceAll("_", " ")}</span><ChevronDown className="equipment-chevron" size={18} /></summary>
        <div className="equipment-request-details"><p>{request.justification}</p>{request.ticket_number && request.ticket_id && <p className="equipment-ticket-reference">Linked ticket: {(request.requester_id === userId || isAdmin || request.can_fulfill) ? <a href={`?ticket=${encodeURIComponent(request.ticket_id)}`}>HD-{request.ticket_number}</a> : `HD-${request.ticket_number}`}</p>}{request.selected_option && <p>Option: {request.selected_option}</p>}{request.ticket_custom_fields && Object.keys(request.ticket_custom_fields).length > 0 && <dl className="equipment-submitted-answers">{Object.entries(request.ticket_custom_fields).filter(([key]) => key !== "businessReason" && key !== "itemName").map(([key, value]) => <div key={key}><dt>{key.replace(/([A-Z])/g, " $1").replaceAll("_", " ")}</dt><dd>{String(value ?? "—")}</dd></div>)}</dl>}{request.ticket_attachments?.length > 0 && (request.requester_id === userId || isAdmin || request.can_fulfill || (request.status === "pending" && request.approver_ids.includes(userId))) && <div className="equipment-approval-attachments"><strong>Attachments</strong>{request.ticket_attachments.map((attachment) => <a key={attachment.id} href={`/api/equipment/requests/${request.id}/attachments/${attachment.id}?preview=true`} target="_blank" rel="noreferrer">{attachment.name}</a>)}</div>}{reviewDetails[request.id]?.comments.length ? <div className="equipment-approval-comments"><strong>Public replies</strong>{reviewDetails[request.id].comments.map((comment, index) => <p key={`${comment.created_at}-${index}`}><strong>{comment.author_name}:</strong> {comment.body}</p>)}</div> : null}{request.decision_note && <p>{request.decision_note}</p>}
          <div className="form-actions">{(request.status === "pending" && request.requester_id !== userId && (isAdmin || request.approver_ids.includes(userId)) ? ["approved", "declined"] : request.status === "delivered" && request.requester_id === userId ? ["confirmed"] : canFulfill && request.can_fulfill ? ({ approved: ["ordered"], ordered: ["setup"], setup: ["delivered"] } as Record<string, string[]>)[request.status] ?? [] : []).map((status) => <button type="button" className={status === "declined" ? "secondary-button" : "primary-button"} disabled={busy} key={status} onClick={() => void save(`/requests/${request.id}`, "PATCH", { status })}>{status === "confirmed" ? "Confirm receipt" : status === "declined" ? "Decline" : `Mark ${status}`}</button>)}</div>
        </div>
      </details>)}
    </section>
  </div>;
}
