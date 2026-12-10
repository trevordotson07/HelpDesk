import { useEffect, useState } from 'react';
import { MailWarning, RotateCcw } from 'lucide-react';

type Delivery = { id:number;channel:string;recipient:string|null;event_key:string;attempts:number;last_error:string|null;created_at:string };
type Status = { counts:{status:string;count:number}[];failures:Delivery[] };

export function NotificationDeliveriesCard() {
  const [data,setData]=useState<Status|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState<number|null>(null);
  async function load() {
    const response=await fetch('/api/admin/notification-deliveries',{credentials:'same-origin'});
    if(!response.ok)throw new Error('Delivery status could not be loaded.');
    setData(await response.json() as Status);
  }
  useEffect(()=>{void load().catch((reason:unknown)=>setError(reason instanceof Error?reason.message:'Delivery status could not be loaded.'));},[]);
  async function retry(id:number) {
    setBusy(id);setError('');
    try {const response=await fetch(`/api/admin/notification-deliveries/${id}/retry`,{method:'POST',credentials:'same-origin'});if(!response.ok)throw new Error('Could not retry this delivery.');await load();}
    catch(reason){setError(reason instanceof Error?reason.message:'Could not retry this delivery.');}
    finally{setBusy(null);}
  }
  const count=(key:string)=>data?.counts.find((item)=>item.status===key)?.count??0;
  return <details id="settings-deliveries" className="panel settings-card settings-collapsible-card" aria-labelledby="delivery-settings-title">
    <summary className="panel-heading settings-card-heading settings-collapsible-heading"><div className="settings-heading-icon settings-heading-icon-blue"><MailWarning size={16} strokeWidth={1.7}/></div><div className="settings-card-title"><h2 id="delivery-settings-title">Notification delivery</h2><p>Email and Teams retry automatically after temporary failures.</p></div><span className="settings-status">{count('failed')} failed</span></summary>
    <div className="settings-collapsible-content"><p>{count('pending')} pending · {count('sent')} delivered · {count('failed')} need attention</p>
      {error&&<p role="alert" className="settings-alert settings-alert-error">{error}</p>}
      {data?.failures.length===0&&<p>No failed deliveries.</p>}
      {data?.failures.map((delivery)=><div className="notification-delivery-row" key={delivery.id}><div><strong>{delivery.channel==='teams'?'Teams':'Email'} · {delivery.event_key}</strong><small>{delivery.recipient||'Organization workflow'} · {new Date(delivery.created_at).toLocaleString()}</small><small>{delivery.last_error||'Delivery failed'}</small></div><button type="button" className="secondary-button" disabled={busy!==null} onClick={()=>void retry(delivery.id)}><RotateCcw size={14}/>Retry</button></div>)}
    </div>
  </details>;
}
