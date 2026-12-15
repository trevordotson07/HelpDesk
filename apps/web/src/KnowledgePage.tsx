import { ProductGuides } from "./ProductGuides.js";
import type { ProductGuide } from "./product-guides.js";
import { useEffect, useRef, useState } from "react";
import { BookOpen, ChevronLeft, Plus, Search } from "lucide-react";
import { AdminCreateModal } from "./AdminCreateModal.js";

export type HelpArticle = {
  id: string; category_id: string | null; category_name: string | null; title: string; body: string;
  audience: "requester" | "staff"; status: "draft" | "published" | "archived";
  author_id: string; author_name: string; updated_at: string;
};
type Category = { id: string; name: string };
type Draft = { title: string; body: string; categoryId: string; audience: "requester" | "staff"; status: HelpArticle["status"] };
const blank: Draft = { title: "", body: "", categoryId: "", audience: "requester", status: "draft" };

function safeInline(value: string) {
  const pieces = value.split(/(\[[^\]]+\]\([^)]*\))/g);
  return pieces.map((piece, index) => {
    const match = /^\[([^\]]+)\]\(([^)]*)\)$/.exec(piece);
    if (!match) return piece;
    try {
      const url = new URL(match[2]!, window.location.origin);
      if (url.protocol === "https:" || url.protocol === "http:") return <a key={index} href={url.href} target="_blank" rel="noopener noreferrer">{match[1]}</a>;
    } catch { /* Invalid links appear as text. */ }
    return piece;
  });
}

function ArticleBody({ body }: { body: string }) {
  return <div className="knowledge-body">{body.split(/\n\s*\n/).map((block, index) => {
    const image=/^!\[HelpDesk guide screenshot\]\((\/guides\/[a-z0-9-]+\.png)\)$/.exec(block);
    if(image)return <img key={index} src={image[1]} alt="HelpDesk interface screenshot" style={{maxWidth:"100%",height:"auto"}}/>;
    if (block.startsWith("### ")) return <h3 key={index}>{safeInline(block.slice(4))}</h3>;
    if (block.startsWith("## ")) return <h2 key={index}>{safeInline(block.slice(3))}</h2>;
    if (block.startsWith("# ")) return <h2 key={index}>{safeInline(block.slice(2))}</h2>;
    const lines = block.split("\n");
    if (lines.every((line) => /^[-*] /.test(line))) return <ul key={index}>{lines.map((line, item) => <li key={item}>{safeInline(line.slice(2))}</li>)}</ul>;
    return <p key={index}>{lines.map((line, lineIndex) => <span key={lineIndex}>{lineIndex > 0 && <br />}{safeInline(line)}</span>)}</p>;
  })}</div>;
}

export function KnowledgePage({ userId, canDraft, canPublish, staff, onReplay }: { userId: string; canDraft: boolean; canPublish: boolean; staff:boolean; onReplay?:()=>void }) {
  const initialArticleId = useRef(new URLSearchParams(window.location.search).get("article"));
  const [articles, setArticles] = useState<HelpArticle[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [productMode,setProductMode]=useState(false);
  const [nextOffset,setNextOffset]=useState<number|null>(null);
  const [revisions,setRevisions]=useState<Array<{id:string;title:string;created_at:string;editor_name:string}>>([]);
  const [revisionNext,setRevisionNext]=useState<number|null>(null);
  const [showHistory,setShowHistory]=useState(false);
  const [feedbackMessage,setFeedbackMessage]=useState('');
  const [feedbackReason,setFeedbackReason]=useState('');
  const [showFeedbackReason,setShowFeedbackReason]=useState(false);
  const [feedbackSummary,setFeedbackSummary]=useState<Array<{id:string;title:string;helpful:number;unhelpful:number}>|null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<HelpArticle | null>(null);
  const [editing, setEditing] = useState<HelpArticle | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [newCategory, setNewCategory] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (selected) url.searchParams.set("article", selected.id);
    else url.searchParams.delete("article");
    window.history.replaceState(window.history.state, "", url);
  }, [selected?.id]);

  const loadVersion = useRef(0);
  async function load(search = query, selectedCategory = category, offset=0) {
    const version = ++loadVersion.current;
    const params = new URLSearchParams();
    if(offset)params.set("offset",String(offset));
    if (search.trim()) params.set("q", search.trim());
    if (selectedCategory) params.set("category", selectedCategory);
    const [articleResponse, categoryResponse] = await Promise.all([
      fetch(`/api/knowledge?${params}`, { credentials: "same-origin" }),
      fetch("/api/knowledge/categories", { credentials: "same-origin" }),
    ]);
    if (!articleResponse.ok || !categoryResponse.ok) throw new Error("Help articles could not be loaded.");
    const [articles, categories] = await Promise.all([articleResponse.json(), categoryResponse.json()]);
    if (version !== loadVersion.current) return;
    setArticles(current=>offset ? [...current,...articles.articles] : articles.articles);
    setNextOffset(articles.nextOffset ?? null);
    setCategories(categories.categories);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Help articles could not be loaded.")); }, 250);
    return () => { loadVersion.current++; window.clearTimeout(timer); };
  }, [query, category]);

  useEffect(() => {
    const articleId = initialArticleId.current;
    if (!articleId) return;
    void fetch(`/api/knowledge/${encodeURIComponent(articleId)}`, { credentials: "same-origin" })
      .then(async (response) => { if (!response.ok) throw new Error("This article is unavailable."); return response.json() as Promise<{ article: HelpArticle }>; })
      .then((result) => setSelected(result.article))
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "This article is unavailable."));
  }, []);

  async function history(offset=0){
    if(!selected)return;
    try {
      const response=await fetch(`/api/knowledge/${selected.id}/revisions?offset=${offset}`);
      if(!response.ok)throw new Error();
      const result=await response.json() as {revisions:typeof revisions;nextOffset:number|null};
      setRevisions(current=>offset?[...current,...result.revisions]:result.revisions);setRevisionNext(result.nextOffset);setShowHistory(true);
    }catch{setError('Revision history could not be loaded.');}
  }
  async function feedback(helpful:boolean){
    if(!selected)return;
    const response=await fetch(`/api/knowledge/${selected.id}/feedback`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({helpful,explanation:helpful?undefined:feedbackReason})}).catch(()=>null);
    setFeedbackMessage(response?.ok?'Thanks for your feedback.':'Feedback could not be saved.');
    if(response?.ok)setShowFeedbackReason(false);
  }
  useEffect(()=>{setShowHistory(false);setFeedbackMessage('');setFeedbackReason('');setShowFeedbackReason(false);},[selected?.id]);
  function openEdit(article: HelpArticle | "new") {
    setEditing(article);
    setDraft(article === "new" ? blank : { title: article.title, body: article.body, categoryId: article.category_id ?? "", audience: article.audience, status: article.status });
    setError("");
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setBusy(true); setError("");
    try {
      const url = editing === "new" ? "/api/knowledge" : `/api/knowledge/${editing.id}`;
      const response = await fetch(url, { method: editing === "new" ? "POST" : "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(result?.message ?? "Article could not be saved.");
      }
      const result = await response.json() as { article: HelpArticle };
      setEditing(null); setSelected(result.article);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Article could not be saved."); }
    finally { setBusy(false); }
  }

  async function changeStatus(status: HelpArticle["status"]) {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/knowledge/${selected.id}`, { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
      if (!response.ok) throw new Error("Article status could not be changed.");
      setSelected(((await response.json()) as { article: HelpArticle }).article);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Article status could not be changed."); }
    finally { setBusy(false); }
  }

  async function addCategory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch("/api/knowledge/categories", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newCategory }) });
      if (!response.ok) throw new Error("Category could not be created.");
      setNewCategory(""); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Category could not be created."); }
    finally { setBusy(false); }
  }

  async function copyGuide(guide:ProductGuide){
    const response=await fetch('/api/knowledge',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:guide.title,body:guide.steps.map((step,i)=>`${i+1}. ${step}`).join('\n\n')+`\n\n![HelpDesk guide screenshot](/guides/${guide.image}.png)`,audience:guide.audience==='all'?'requester':'staff',categoryId:null})});
    if(!response.ok)throw new Error('Copy failed');
    const result=await response.json() as {article:HelpArticle};
    setProductMode(false);setSelected(result.article);await load();
  }
  return <div className="knowledge-page">
    <div className="form-actions"><button type="button" onClick={onReplay}>Replay workspace tutorial</button>
      <button type="button" onClick={()=>{setProductMode(v=>!v);setSelected(null);}}>{productMode?'Organization articles':'Product guides'}</button></div>
    <div className="page-heading-row"><div><h1>Help center</h1><p className="page-description">Find answers and guidance from your IT team.</p></div>
      {canDraft && <button className="primary-button" type="button" onClick={() => openEdit("new")}><Plus size={16} />New article</button>}</div>
    {error && <p className="settings-alert settings-alert-error" role="alert">{error}</p>}
    {productMode && <ProductGuides staff={staff||canDraft||canPublish} admin={canPublish} onCopy={copyGuide}/>}
    {!productMode && <>
    {selected ? <section className="panel knowledge-article">
      <button type="button" className="quiet-button" onClick={() => { setSelected(null); setError(""); }}><ChevronLeft size={16} />All articles</button>
      <div className="knowledge-article-heading"><div><small>{selected.category_name ?? "General"} · {selected.author_name}</small><h2>{selected.title}</h2></div>
        {canPublish && <span className="equipment-badge">{selected.status}</span>}</div>
      <ArticleBody body={selected.body} />
      {selected.status==='published' && <div className="form-actions"><span>Did this help?</span><button onClick={()=>void feedback(true)}>Yes</button><button onClick={()=>setShowFeedbackReason(true)}>No</button><span role="status">{feedbackMessage}</span></div>}
      {showFeedbackReason && <form onSubmit={e=>{e.preventDefault();void feedback(false);}}><label>What could be improved? (optional)<textarea maxLength={500} value={feedbackReason} onChange={e=>setFeedbackReason(e.target.value)}/></label><button type="submit">Send feedback</button></form>}
      {(canPublish || canDraft && selected.author_id===userId) && <div><button onClick={()=>showHistory?setShowHistory(false):void history()}>Revision history</button>
        {showHistory&&<><ul>{revisions.map(r=><li key={r.id}>{r.title} · {r.editor_name} · {new Date(r.created_at).toLocaleString()}</li>)}</ul>{revisionNext!==null&&<button onClick={()=>void history(revisionNext)}>Load more revisions</button>}</>}
      </div>}
      {(canPublish || selected.status === "draft" && canDraft && selected.author_id === userId) && <div className="form-actions">
        <button className="secondary-button" type="button" onClick={() => openEdit(selected)}>Edit</button>
        {canPublish && selected.status !== "published" && <button className="primary-button" disabled={busy} type="button" onClick={() => void changeStatus("published")}>Publish</button>}
        {canPublish && selected.status === "published" && <button className="secondary-button" disabled={busy} type="button" onClick={() => void changeStatus("archived")}>Archive</button>}
      </div>}
    </section> : <>
      <div className="panel knowledge-filters"><label><Search size={17} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search help articles" aria-label="Search help articles" /></label>
        <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Filter by category"><option value="">All categories</option>{categories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></div>
      <div className="knowledge-grid">{articles.map((article) => <button type="button" className="panel knowledge-card" key={article.id} onClick={() => setSelected(article)}>
        <BookOpen size={19} /><span><small>{article.category_name ?? "General"}{canDraft && article.status !== "published" ? ` · ${article.status}` : ""}</small><strong>{article.title}</strong><span>{article.body.slice(0, 160) || "Draft article"}</span></span>
      </button>)}</div>
      {articles.length === 0 && <div className="panel knowledge-empty"><BookOpen size={24} /><h2>No matching articles</h2><p>{canDraft ? "Create an article or try another search." : "Try another search or submit an IT request."}</p></div>}
      {canPublish && <section className="panel"><button type="button" onClick={async()=>{
        if(feedbackSummary){setFeedbackSummary(null);return;}
        try{const response=await fetch('/api/knowledge/feedback/summary');if(!response.ok)throw new Error();const result=await response.json() as {articles:NonNullable<typeof feedbackSummary>};setFeedbackSummary(result.articles);}catch{setError('Feedback summary could not be loaded.');}
      }}>Article feedback summary</button>
        {feedbackSummary?.length===0 && <p>No feedback recorded yet.</p>}
        {feedbackSummary?.map(row=><p key={row.id}>{row.title} · {row.helpful} helpful · {row.unhelpful} unhelpful</p>)}
      </section>}
      {canPublish && <form className="panel knowledge-category-form" onSubmit={(event) => void addCategory(event)}><label>New category<input value={newCategory} maxLength={100} onChange={(event) => setNewCategory(event.target.value)} placeholder="e.g. Accounts and access" required /></label><button className="secondary-button" disabled={busy}>Add category</button></form>}
    </>}
    {!selected && nextOffset!==null && <button onClick={()=>void load(query,category,nextOffset).catch(()=>setError('More articles could not be loaded.'))}>Load more articles</button>}
    </>}
    {editing && <AdminCreateModal title={editing === "new" ? "New help article" : "Edit help article"} description="Write an answer that your team can reuse. Administrators review and publish articles." onClose={() => setEditing(null)} busy={busy}>
      <form className="admin-create-form" onSubmit={(event) => void save(event)}>
        <label>Title<input required maxLength={180} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
        <div className="form-row"><label>Category<select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })}><option value="">General</option>{categories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          {canPublish && <label>Audience<select value={draft.audience} onChange={(event) => setDraft({ ...draft, audience: event.target.value as Draft["audience"] })}><option value="requester">Everyone signed in</option><option value="staff">Staff only</option></select></label>}</div>
        <label>Article content<textarea required rows={12} maxLength={50_000} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} placeholder="Explain the steps clearly." /></label>
        <p className="equipment-form-hint">Formatting: # Heading, ## Section, - list item, [link text](https://example.com).</p>
        <div className="form-actions"><button className="primary-button" disabled={busy}>Save draft</button><button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancel</button></div>
      </form>
    </AdminCreateModal>}
  </div>;
}
