import { useState } from 'react';
import { productGuides, type ProductGuide } from './product-guides.js';
export function ProductGuides({staff,admin,onCopy}:{staff:boolean;admin:boolean;onCopy:(guide:ProductGuide)=>Promise<void>}){
  const [selected,setSelected]=useState<ProductGuide|null>(null);
  const [search,setSearch]=useState('');
  const [error,setError]=useState('');
  const guides=productGuides.filter(g=>(g.audience==='all'||g.audience==='staff'&&staff||g.audience==='admin'&&admin)&&`${g.title} ${g.summary}`.toLowerCase().includes(search.toLowerCase()));
  return <section className="panel knowledge-article" style={{padding:20}}>
    {selected ? <>
      <button onClick={()=>setSelected(null)}>All product guides</button>
      <h2>{selected.title}</h2><p>{selected.summary}</p>
      <ol>{selected.steps.map(step=><li key={step}>{step}</li>)}</ol>
      <img style={{width:'100%',height:'auto',borderRadius:8}} src={`/guides/${selected.image}.png`} alt={`HelpDesk interface for ${selected.title}`}/>
      {admin&&<button onClick={()=>void onCopy(selected).catch(()=>setError('Could not copy this guide.'))}>Copy to organization articles</button>}
      {error&&<p role="alert">{error}</p>}
    </>:<>
      <h2>Product guides</h2><p>Built-in instructions for using HelpDesk.</p>
      <input aria-label="Search product guides" placeholder="Search guides" value={search} onChange={e=>setSearch(e.target.value)}/>
      <div className="knowledge-grid">{guides.map(g=><button className="panel knowledge-card" key={g.slug} onClick={()=>{setError('');setSelected(g);}}><strong>{g.title}</strong><span>{g.summary}</span></button>)}</div>
    </>}
  </section>;
}
