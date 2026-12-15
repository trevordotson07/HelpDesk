import { useEffect, useState } from 'react';
import { ArrowUpCircle, ExternalLink, RefreshCw } from 'lucide-react';

export type UpdateStatus = {
  installedVersion:string; channel:'stable'|'beta'; automatic:boolean; emailEnabled:boolean;
  checkedAt:string|null; attemptedAt:string|null; manualNextAt?:string|null; error:string|null; available:boolean;
  release:{version:string;url:string;publishedAt:string;summary:string;prerelease:boolean}|null;
};
export function UpdatesCard({onChange,initiallyOpen=false}:{onChange?:()=>void;initiallyOpen?:boolean}) {
  const [status,setStatus]=useState<UpdateStatus|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{const controller=new AbortController();fetch('/api/admin/updates',{signal:controller.signal}).then(async r=>{if(!r.ok)throw new Error();return r.json() as Promise<UpdateStatus>;}).then(setStatus).catch(()=>{if(!controller.signal.aborted)setError('Update settings could not be loaded.');});return()=>controller.abort();},[]);
  async function action(path:string, body?:unknown){
    setBusy(true);setError('');
    try{
      const r=await fetch('/api/admin/updates'+path,{method:body?'PATCH':'POST',headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
      if(!r.ok)throw new Error();
      setStatus(await r.json() as UpdateStatus);onChange?.();
    }catch{setError('The update settings could not be changed. Try again.');}finally{setBusy(false);}
  }
  function save(change:Partial<Pick<UpdateStatus,'automatic'|'channel'|'emailEnabled'>>){
    if(status)void action('',{automatic:status.automatic,channel:status.channel,emailEnabled:status.emailEnabled,...change});
  }
  return <details className="panel settings-card settings-collapsible-card" id={initiallyOpen?undefined:"settings-updates"} open={initiallyOpen || undefined}>
    <summary className="panel-heading settings-card-heading settings-collapsible-heading"><span className="settings-heading-icon settings-heading-icon-blue"><ArrowUpCircle size={16}/></span><span className="settings-card-title"><h2>Updates</h2><p>Check GitHub releases and manage update alerts.</p></span></summary>
    <div className="settings-collapsible-content updates-content">
      {error&&<p role="alert">{error}</p>}
      {status&&<>
        <p>Installed version <strong>{status.installedVersion}</strong></p>
        <p role="status">{!status.automatic?'Automatic checks disabled · ':''}{status.error?'Last check failed':status.available?'Update available':status.checkedAt?(status.release?'Up to date':'No eligible releases found'):'Never checked'}</p>
        {status.error&&<p>{status.error}</p>}
        {status.checkedAt&&<small>Last successful check {new Date(status.checkedAt).toLocaleString()}</small>}
        {status.release&&<p>Latest eligible release <strong>{status.release.version}</strong> · <a href={status.release.url} target="_blank" rel="noopener noreferrer">View GitHub release <ExternalLink size={14}/></a></p>}
        {status.available&&<><details><summary>Release notes</summary><pre style={{whiteSpace:'pre-wrap'}}>{status.release?.summary}</pre></details><p>Back up your database, attachments and configuration before following the installation upgrade instructions.</p></>}
        <label><input type="checkbox" disabled={busy} checked={status.automatic} onChange={e=>save({automatic:e.target.checked})}/> Check automatically every 24 hours</label>
        <label>Release channel <select disabled={busy} value={status.channel} onChange={e=>save({channel:e.target.value as 'stable'|'beta'})}><option value="stable">Stable releases</option><option value="beta">Stable and beta releases</option></select></label>
        <label><input type="checkbox" disabled={busy} checked={status.emailEnabled} onChange={e=>save({emailEnabled:e.target.checked})}/> Email administrators about updates when SMTP and their email preferences allow it</label>
        {status.manualNextAt && new Date(status.manualNextAt).getTime()>Date.now() && <small>Next manual check after {new Date(status.manualNextAt).toLocaleString()}.</small>}
        <button type="button" className="secondary-button" disabled={busy || Boolean(status.manualNextAt && new Date(status.manualNextAt).getTime()>Date.now())} onClick={()=>void action('/check')}><RefreshCw size={15}/> Check for updates</button>
      </>}
    </div>
  </details>;
}
