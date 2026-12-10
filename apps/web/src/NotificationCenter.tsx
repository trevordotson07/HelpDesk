import { useCallback, useEffect, useState, useRef } from 'react';
import { Bell, Check, CheckCheck, CircleAlert, Inbox } from 'lucide-react';

export type UserNotification = {
  id: string;
  ticketId: string;
  ticketNumber: string;
  title: string;
  eventKey: string;
  actorName: string;
  createdAt: string;
  readAt: string | null;
};

const eventLabels: Record<string, string> = {
  ticket_created: 'New ticket',
  ticket_comment_added: 'New reply',
  ticket_status_changed: 'Status updated',
  ticket_assigned: 'Assignment updated',
  ticket_priority_changed: 'Priority updated',
  ticket_resolved: 'Ticket resolved',
  equipment_approval_requested: 'Approval requested',
  equipment_status_changed: 'Equipment updated',
};

function eventLabel(key: string): string {
  return eventLabels[key] ?? key.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function notificationTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function useNotifications(userId: string | undefined, workspace: string) {
  const scope = `${userId ?? ''}:${workspace}`;
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const [items, setItems] = useState<UserNotification[]>([]);
  const [loadedScope, setLoadedScope] = useState('');
  const [error, setError] = useState(false);
  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const response = await fetch(`/api/notifications?workspace=${encodeURIComponent(workspace.toLowerCase())}`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Notifications unavailable');
      const value = await response.json() as { notifications: UserNotification[] };
      if (activeScope.current === scope) {
        setItems(value.notifications);
        setLoadedScope(scope);
        setError(false);
      }
    } catch {
      if (activeScope.current === scope) setError(true);
    }
  }, [userId, workspace, scope]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  async function markRead(ids: string[]) {
    if (!ids.length) return;
    try {
      const response = await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ids, workspace: workspace.toLowerCase() }),
      });
      if (!response.ok) throw new Error('Could not mark notifications as read');
      await refresh();
    } catch { setError(true); }
  }
  return { items: loadedScope === scope ? items : [], error, markRead };
}

export function NotificationList({ items, error, onRead, onOpen }: {
  items: UserNotification[];
  error: boolean;
  onRead: (ids: string[]) => Promise<void>;
  onOpen: (item: UserNotification) => Promise<boolean>;
}) {
  const [openError, setOpenError] = useState('');
  const unread = items.filter((item) => !item.readAt);
  async function open(item: UserNotification) {
    setOpenError('');
    try {
      if (await onOpen(item)) await onRead([item.id]);
    } catch (cause) {
      setOpenError(cause instanceof Error ? cause.message : 'That ticket is unavailable.');
    }
  }
  return <div className="notification-center">
    <div className="notification-toolbar">
      <span className="notification-toolbar-count">{unread.length ? `${unread.length} unread` : 'All caught up'}</span>
      {unread.length > 0 && <button type="button" className="notification-mark-all" onClick={() => void onRead(unread.map((item) => item.id))}><CheckCheck size={15} /> Mark all read</button>}
    </div>
    {openError && <p className="notification-feedback" role="alert"><CircleAlert size={16} />{openError}</p>}
    {error && <p className="notification-feedback" role="alert"><CircleAlert size={16} />Notifications could not be refreshed. Showing the latest available updates.</p>}
    {items.length === 0 ? <div className="notification-empty"><span className="notification-empty-icon"><Inbox size={22} /></span><strong>No notifications yet</strong><p>Ticket updates will appear here when they need your attention.</p></div> :
      <div className="notification-feed" role="list" aria-label="Ticket notifications">
        {items.map((item) => <article className={`notification-feed-item ${item.readAt ? 'is-read' : 'is-unread'}`} role="listitem" key={item.id}>
          <span className="notification-feed-icon" aria-hidden="true"><Bell size={17} /></span>
          <div className="notification-feed-content">
            <div className="notification-feed-top"><strong>{eventLabel(item.eventKey)}</strong>{!item.readAt && <span className="notification-unread-dot" aria-label="Unread" />}</div>
            <button type="button" className="notification-ticket-link" onClick={() => void open(item)}>{item.title}</button>
            <span className="notification-feed-meta">HD-{item.ticketNumber} · {item.actorName}</span>
            <time dateTime={item.createdAt}>{notificationTime(item.createdAt)}</time>
          </div>
          {!item.readAt && <button type="button" className="notification-read-button" aria-label={`Mark ${item.title} notification as read`} title="Mark as read" onClick={() => void onRead([item.id])}><Check size={16} /></button>}
        </article>)}
      </div>}
  </div>;
}

export function NotificationPreferences(){const[value,setValue]=useState<{email:boolean;inApp:boolean}|null>(null);const[message,setMessage]=useState('');useEffect(()=>{fetch('/api/notifications/preferences').then(r=>r.ok?r.json():null).then(setValue).catch(()=>setMessage('Preferences unavailable.'));},[]);async function save(){const response=await fetch('/api/notifications/preferences',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(value)});setMessage(response.ok?'Notification preferences saved.':'Could not save preferences.');}return <details className="panel" style={{padding:24}}><summary style={{cursor:'pointer'}}><strong>Notification preferences</strong></summary><div style={{paddingTop:16}}>{value&&<><label className="checkbox-field"><input type="checkbox" checked={value.email} onChange={e=>setValue({...value,email:e.target.checked})}/>Email ticket alerts</label><label className="checkbox-field"><input type="checkbox" checked={value.inApp} onChange={e=>setValue({...value,inApp:e.target.checked})}/>In-app ticket alerts</label><button type="button" className="primary-button" onClick={()=>void save()}>Save notification preferences</button></>}{message&&<p role="status">{message}</p>}</div></details>;}
