import { useEffect, useRef, useState } from 'react';
import { BookOpen, X } from 'lucide-react';
type Guide='requester'|'agent'|'admin';
type Step={title:string;body:string;page?:string};
const steps:Record<Guide,Step[]>={
  requester:[
    {title:'Your workspace',body:'Use the navigation to track your requests and find help articles.',page:'My requests'},
    {title:'Create a request',body:'Choose New request, select a category and priority, and describe what you need. You can attach supporting files.'},
    {title:'Track replies',body:'Open a request to read updates or add a reply. Eligible resolved requests can be reopened.',page:'My requests'},
    {title:'Find an answer',body:'Search the Help center for instructions and replay this guide whenever you need it.',page:'Help center'}
  ],
  agent:[
    {title:'Review your queue',body:'Your workspace shows tickets you have permission to work on. Open a ticket to review its history.',page:'Overview'},
    {title:'Claim and respond',body:'Use the ticket actions to claim work. Public replies are visible to the requester; internal notes stay with staff.',page:'All team tickets'},
    {title:'Assignment and handoffs',body:'Use assignment and transfer controls to hand work to another authorized agent or team.'},
    {title:'Saved views',body:'Create personal filters for the queues you use often. Shared views can be enabled in your sidebar.',page:'Saved views'},
    {title:'Help center',body:'Search published articles or draft an article if you have permission.',page:'Help center'}
  ],
  admin:[
    {title:'Admin overview',body:'Review service activity and use the workspace switcher to see other roles.',page:'Overview'},
    {title:'People and permissions',body:'Manage accounts and assign roles. Custom roles can grant individual capabilities.',page:'People & roles'},
    {title:'Teams and forms',body:'Configure teams and routing, then tailor request categories and forms.',page:'Teams & routing'},
    {title:'Equipment',body:'Manage the catalog, approvals and tracked assets in the Equipment section.',page:'Equipment'},
    {title:'Organization settings',body:'Configure branding, notifications, security, backups and update alerts. Back up before upgrading.',page:'Settings'},
    {title:'Product guides',body:'The Help center includes reference guides that can be copied into your organization’s articles.',page:'Help center'}
  ]
};
export function Tutorial({workspace,enabled,navigate,replay,onReplayHandled}:{workspace:string;enabled:boolean;navigate:(page:string,guide:Guide)=>void;replay:number;onReplayHandled?:()=>void}){
  const guide=workspace.toLowerCase() as Guide;
  const [mode,setMode]=useState<'invite'|'tour'|null>(null);
  const [index,setIndex]=useState(0);
  const [available,setAvailable]=useState<Guide[]>([]);
  const [chosen,setChosen]=useState<Guide>(guide);
  const dialog=useRef<HTMLDivElement>(null);
  const seen=useRef(new Set<string>());
  const lastReplay=useRef(0);
  useEffect(()=>{
    if(mode!=='tour')return;
    const page=steps[chosen][index]?.page;
    if(!page)return;
    const target=[...document.querySelectorAll<HTMLElement>('[data-tutorial-page]')].find(el=>el.dataset.tutorialPage===page);
    target?.classList.add('tutorial-target');
    return()=>target?.classList.remove('tutorial-target');
  },[mode,chosen,index]);
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    fetch('/api/tutorials',{signal:controller.signal}).then(async r=>r.ok?await r.json() as {guides:{guide:Guide;outcome:string|null}[]}:null)
      .then(data=>{if(!data)return;setAvailable(data.guides.map(g=>g.guide));
        const current=data.guides.find(g=>g.guide===guide);
        if(current&&!current.outcome&&!seen.current.has(guide)){seen.current.add(guide);setChosen(guide);setIndex(0);setMode('invite');}
      }).catch(()=>undefined);
    return()=>controller.abort();
  },[enabled,guide]);
  useEffect(()=>{if(enabled&&replay>lastReplay.current){lastReplay.current=replay;setChosen(guide);setIndex(0);setMode('tour');onReplayHandled?.();}},[replay,enabled,guide,onReplayHandled]);
  useEffect(()=>{
    if(!mode)return;
    const previous=document.activeElement as HTMLElement|null;
    dialog.current?.focus();
    return()=>previous?.focus();
  },[mode]);
  async function finish(outcome:'dismissed'|'completed'){
    const current=chosen;setMode(null);
    await fetch('/api/tutorials',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({guide:current,outcome})}).catch(()=>undefined);
  }
  function go(n:number){setIndex(n);const page=steps[chosen][n]?.page;if(page)navigate(page,chosen);}
  if(!mode)return null;
  const step=steps[chosen][index]!;
  return <div className={mode==="invite"?"modal-backdrop":"tutorial-floating"}><div className="request-modal" ref={dialog} tabIndex={-1} role="dialog" aria-modal={mode==="invite"} aria-labelledby="tutorial-title"
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();void finish('dismissed');}if(e.key==='Tab' && mode==='invite'){
      const focusable=dialog.current?.querySelectorAll<HTMLElement>('button,select,a[href]');
      if(!focusable?.length)return;
      const first=focusable[0]!,last=focusable[focusable.length-1]!;
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }}}>
    <div className="modal-header"><div><span className="modal-kicker"><BookOpen size={15}/> HELP GUIDE</span><h2 id="tutorial-title">{mode==='invite'?'Welcome to HelpDesk':step.title}</h2></div>
      <button className="icon-button" aria-label="Close tutorial" onClick={()=>void finish('dismissed')}><X size={18}/></button></div>
    <div style={{padding:20,display:'grid',gap:14}}>
      {available.length>1&&<label>Guide <select value={chosen} onChange={e=>{setChosen(e.target.value as Guide);setIndex(0);}}>{available.map(g=><option key={g} value={g}>{g}</option>)}</select></label>}
      {mode==='invite'?<><p>Take a short tour of your {chosen} workspace. You can replay it from the Help center at any time.</p>
        <button className="primary-button" onClick={()=>{setMode('tour');go(0);}}>Start tutorial</button>
        <button onClick={()=>void finish('dismissed')}>Skip for now</button></>:
        <><small>Step {index+1} of {steps[chosen].length}</small><p>{step.body}</p>
          {step.page&&<button onClick={()=>navigate(step.page!,chosen)}>Show this screen</button>}
          <div className="modal-actions"><button onClick={()=>void finish('dismissed')}>Skip</button>
          <button disabled={index===0} onClick={()=>go(index-1)}>Back</button>
          <button className="primary-button" onClick={()=>index===steps[chosen].length-1?void finish('completed'):go(index+1)}>{index===steps[chosen].length-1?'Finish':'Next'}</button></div></>}
    </div>
  </div></div>;
}
