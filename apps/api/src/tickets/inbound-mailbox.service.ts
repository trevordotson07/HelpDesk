import { ConflictException, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { DatabaseService } from "../database/database.service.js";
import { maxAttachmentBytes, maxAttachmentsPerUpload, isAttachmentTypeAllowed } from "./attachment.config.js";

type Provider = "gmail" | "imap" | "microsoft_graph";
const maxRawMessageBytes = 15 * 1024 * 1024;

@Injectable()
export class InboundMailboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboundMailboxService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private readonly database: DatabaseService) {}

  onModuleInit() {
    if (!configuredProvider()) return;
    this.timer = setInterval(() => void this.poll(), 60_000);
    this.timer.unref();
    void this.poll();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async poll() {
    const provider = configuredProvider();
    if (!provider || this.running) return;
    this.running = true;
    try {
      if (provider === "microsoft_graph") await this.pollGraph();
      else await this.pollImap(provider);
      await this.recordState(provider, "ok", null);
    } catch (error) {
      this.logger.warn(`Inbound mailbox poll failed: ${error instanceof Error ? error.message : "unknown error"}`);
      await this.recordState(provider, "failed", "Mailbox polling failed. Check credentials, TLS, and network access.").catch(() => undefined);
    } finally { this.running = false; }
  }

  async testConnection(){
    const provider=configuredProvider();
    if(!provider)return {ok:false,message:'No incoming mailbox provider is configured.'};
    try {
      if(provider==='microsoft_graph'){
        const tenant=process.env.INBOUND_GRAPH_TENANT_ID?.trim(),clientId=process.env.INBOUND_GRAPH_CLIENT_ID?.trim(),
          secret=readSecret('INBOUND_GRAPH_CLIENT_SECRET'),mailbox=process.env.INBOUND_GRAPH_MAILBOX?.trim();
        if(!tenant||!clientId||!secret||!mailbox)return {ok:false,message:'Microsoft mailbox settings are incomplete.'};
        const token=await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,{
          method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:clientId,client_secret:secret,scope:'https://graph.microsoft.com/.default'}),signal:AbortSignal.timeout(15000)});
        if(!token.ok)return {ok:false,message:'Microsoft authentication failed. Check the application credentials.'};
        const value=await token.json() as {access_token?:string};
        if(!value.access_token)return {ok:false,message:'Microsoft authentication did not return a token.'};
        const response=await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/mailFolders/inbox?$select=id`,{
          headers:{Authorization:`Bearer ${value.access_token}`},signal:AbortSignal.timeout(15000)});
        if(!response.ok)return {ok:false,message:'The application cannot read this mailbox. Check Mail.Read access.'};
      }else{
        const host=provider==='gmail'?'imap.gmail.com':process.env.INBOUND_IMAP_HOST?.trim();
        const user=process.env.INBOUND_IMAP_USERNAME?.trim(),pass=readSecret('INBOUND_IMAP_PASSWORD');
        if(!host||!user||!pass)return {ok:false,message:'IMAP settings are incomplete.'};
        const client=new ImapFlow({host,port:Number(process.env.INBOUND_IMAP_PORT||993),secure:true,auth:{user,pass},logger:false,socketTimeout:15000});
        try{await client.connect();const lock=await client.getMailboxLock('INBOX',{readOnly:true});lock.release();}
        finally{await client.logout().catch(()=>client.close());}
      }
      return {ok:true,message:'Mailbox authentication and read access verified.',checkedAt:new Date().toISOString()};
    }catch{return {ok:false,message:'Connection failed. Check credentials, TLS, network access and mailbox permissions.'};}
  }
  async catchUp(from:Date,to:Date){
    const provider=configuredProvider();
    if(!provider)return {ok:false,message:'No incoming mailbox provider is configured.'};
    if(this.running)throw new ConflictException('Mailbox polling is already running. Try again shortly.');
    this.running=true;
    let scanned=0,added=0,truncated=false;
    const limit=500;
    try{
      if(provider==='microsoft_graph'){
        const tenant=process.env.INBOUND_GRAPH_TENANT_ID?.trim(),clientId=process.env.INBOUND_GRAPH_CLIENT_ID?.trim(),
          secret=readSecret('INBOUND_GRAPH_CLIENT_SECRET'),mailbox=process.env.INBOUND_GRAPH_MAILBOX?.trim();
        if(!tenant||!clientId||!secret||!mailbox)throw new Error('Incomplete settings');
        const tokenResponse=await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,{
          method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:clientId,client_secret:secret,scope:'https://graph.microsoft.com/.default'}),signal:AbortSignal.timeout(15000)});
        if(!tokenResponse.ok)throw new Error('Authorization failed');
        const token=await tokenResponse.json() as {access_token?:string};
        if(!token.access_token)throw new Error('Missing token');
        const headers={Authorization:`Bearer ${token.access_token}`};
        const base=`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages`;
        const query=new URLSearchParams({'$select':'id,receivedDateTime','$top':'50','$filter':`receivedDateTime ge ${from.toISOString()} and receivedDateTime lt ${to.toISOString()}`});
        let next:string|null=base+'?'+query.toString();
        while(next && scanned<limit){
          if(!next.startsWith('https://graph.microsoft.com/'))throw new Error('Invalid paging address');
          const response=await fetch(next,{headers,signal:AbortSignal.timeout(20000)});
          if(!response.ok)throw new Error('Mailbox search failed');
          const page=await response.json() as {value:Array<{id:string}>;'@odata.nextLink'?:string};
          for(const message of page.value){
            if(scanned>=limit){truncated=true;break;}
            scanned++;
            const key=`microsoft_graph:${mailbox}:${message.id}`;
            if(await this.exists(key))continue;
            await this.readGraphMessage(base,message.id,headers,key);added++;
          }
          next=page['@odata.nextLink']??null;
        }
        truncated=truncated||Boolean(next);
      }else{
        const host=provider==='gmail'?'imap.gmail.com':process.env.INBOUND_IMAP_HOST?.trim();
        const user=process.env.INBOUND_IMAP_USERNAME?.trim(),pass=readSecret('INBOUND_IMAP_PASSWORD');
        if(!host||!user||!pass)throw new Error('Incomplete settings');
        const client=new ImapFlow({host,port:Number(process.env.INBOUND_IMAP_PORT||993),secure:true,auth:{user,pass},logger:false,socketTimeout:30000});
        await client.connect();
        try{
          const lock=await client.getMailboxLock('INBOX',{readOnly:true});
          try{
            const validity=client.mailbox?client.mailbox.uidValidity.toString():'unknown';
            // IMAP search dates have day precision. Filter the exact UTC range using internal dates.
            const found=await client.search({since:new Date(from.getTime()-86400000),before:new Date(to.getTime()+86400000)},{uid:true})||[];
            const matches:number[]=[];
            for(let start=0;start<found.length && !truncated;start+=100){
              for await(const meta of client.fetch(found.slice(start,start+100).join(','),{uid:true,size:true,internalDate:true},{uid:true})){
                const date=meta.internalDate ? new Date(meta.internalDate).getTime() : NaN;
                if(date>=from.getTime()&&date<to.getTime()){
                  if(matches.length>=limit){truncated=true;continue;}
                  matches.push(meta.uid);
                }
              }
            }
            scanned=matches.length;
            for(const uid of matches){
              const key=`${provider}:${host}:${user}:${validity}:${uid}`;
              if(await this.exists(key))continue;
              const meta=await client.fetchOne(String(uid),{uid:true,size:true},{uid:true});
              if(!meta)continue;
              if((meta.size??0)>maxRawMessageBytes){await this.flag(key,'Message exceeds 15 MB.');added++;continue;}
              const message=await client.fetchOne(String(uid),{source:true},{uid:true});
              if(message && message.source){await this.quarantine(key,message.source);added++;}
            }
          }finally{lock.release();}
        }finally{await client.logout().catch(()=>client.close());}
      }
      return {ok:true,scanned,added,truncated,message:'Mailbox review scan completed. Existing messages were left unchanged.'};
    }catch{
      return {ok:false,scanned,added,truncated,message:'The scan failed. Check mailbox access and retry. Messages already added remain in the review queue.'};
    }finally{this.running=false;}
  }
  private async readGraphMessage(base:string,id:string,headers:Record<string,string>,key:string){
    const raw=await fetch(`${base}/${encodeURIComponent(id)}/$value`,{headers,signal:AbortSignal.timeout(30000)});
    if(raw.status===404)return;
    if(!raw.ok||!raw.body)throw new Error('Microsoft mailbox message fetch failed.');
    const reader=raw.body.getReader();const chunks:Uint8Array[]=[];let size=0;
    while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;
      if(size>maxRawMessageBytes){await reader.cancel();break;}chunks.push(chunk.value);}
    if(size>maxRawMessageBytes)await this.flag(key,'Message exceeds 15 MB.');
    else await this.quarantine(key,Buffer.concat(chunks));
  }
  private mailboxKey(value:string){return createHash('sha256').update(value).digest('hex');}
  private async checkpoint(key:string){
    return (await this.database.query<{cursor:string;validity:string|null;initial_since:Date|null;updated_at:Date}>(
      'SELECT cursor,validity,initial_since,updated_at FROM inbound_mail_checkpoints WHERE mailbox_key=$1',[key])).rows[0];
  }
  private async saveCheckpoint(key:string,cursor:string,validity:string|null,initialSince:Date|null){
    await this.database.query(`INSERT INTO inbound_mail_checkpoints(mailbox_key,cursor,validity,initial_since) VALUES($1,$2,$3,$4)
      ON CONFLICT(mailbox_key) DO UPDATE SET cursor=EXCLUDED.cursor,validity=EXCLUDED.validity,initial_since=EXCLUDED.initial_since,updated_at=now()`,
      [key,cursor,validity,initialSince]);
  }
  private async pollImap(provider: "gmail" | "imap") {
    const host = provider === "gmail" ? "imap.gmail.com" : process.env.INBOUND_IMAP_HOST?.trim();
    const username = process.env.INBOUND_IMAP_USERNAME?.trim();
    const password = readSecret("INBOUND_IMAP_PASSWORD");
    if (!host || !username || !password) throw new Error("IMAP mailbox settings are incomplete.");
    const port = Number(process.env.INBOUND_IMAP_PORT || "993");
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("Invalid IMAP port.");
    const client = new ImapFlow({ host, port, secure: true, auth: { user: username, pass: password }, logger: false, socketTimeout: 30_000 });
    await client.connect();
    try {
      const lock = await client.getMailboxLock("INBOX");
      try {
        const validity = client.mailbox ? client.mailbox.uidValidity.toString() : "unknown";
        const mailboxKey=this.mailboxKey(`${provider}:${host}:${username}`);
        const checkpoint=await this.checkpoint(mailboxKey);
        const previous=checkpoint?.validity===validity ? Number(checkpoint.cursor) : null;
        const initialSince=previous===null ? new Date(Date.now()-7*86_400_000) : null;
        const uids = await client.search(previous===null ? { since: initialSince! } : {uid:`${previous+1}:*`}, { uid: true });
        if (!uids || !uids.length) {
          if(previous===null && client.mailbox)await this.saveCheckpoint(mailboxKey,String(Math.max(0,Number(client.mailbox.uidNext)-1)),validity,null);
          return;
        }
        // IMAP ranges ending in * may include the last UID when the start is beyond it.
        const pendingUids=previous===null?uids:uids.filter(uid=>uid>previous);
        for (let start = 0; start < pendingUids.length; start += 100) {
          const batch = pendingUids.slice(start, start + 100);
          const keys = batch.map(uid => `${provider}:${host}:${username}:${validity}:${uid}`);
          const hashes = keys.map(key => createHash("sha256").update(key).digest("hex"));
          const seen = await this.database.query<{provider_key: string}>("SELECT provider_key FROM inbound_mail_quarantine WHERE provider_key=ANY($1::text[])", [hashes]);
          const processed = new Set(seen.rows.map(row => row.provider_key));
          const unseen = batch.filter((_, index) => !processed.has(hashes[index]));
          if (!unseen.length) continue;
          const download: number[] = [];
          for await (const meta of client.fetch(unseen.join(","), { uid: true, size: true }, { uid: true })) {
            if ((meta.size ?? 0) > maxRawMessageBytes) await this.flag(`${provider}:${host}:${username}:${validity}:${meta.uid}`, "Message exceeds 15 MB.");
            else download.push(meta.uid);
          }
          if (!download.length) continue;
          for await (const message of client.fetch(download.join(","), { uid: true, source: true }, { uid: true })) {
          if (!message.source || message.source.length > maxRawMessageBytes) continue;
          await this.quarantine(`${provider}:${host}:${username}:${validity}:${message.uid}`, message.source);
          }
        }
        const highest=pendingUids.reduce((max,uid)=>Math.max(max,uid),previous??0);
        if(highest>0)await this.saveCheckpoint(mailboxKey,String(highest),validity,null);
      } finally { lock.release(); }
    } finally { await client.logout().catch(() => undefined); }
  }

  private async pollGraph() {
    const tenant = process.env.INBOUND_GRAPH_TENANT_ID?.trim();
    const clientId = process.env.INBOUND_GRAPH_CLIENT_ID?.trim();
    const clientSecret = readSecret("INBOUND_GRAPH_CLIENT_SECRET");
    const mailbox = process.env.INBOUND_GRAPH_MAILBOX?.trim();
    if (!tenant || !clientId || !clientSecret || !mailbox || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mailbox)) throw new Error("Microsoft mailbox settings are incomplete.");
    const tokenResponse = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, scope: "https://graph.microsoft.com/.default" }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!tokenResponse.ok) throw new Error("Microsoft mailbox authorization failed.");
    const token = await tokenResponse.json() as { access_token?: string };
    if (!token.access_token) throw new Error("Microsoft mailbox token is missing.");
    const headers = { Authorization: `Bearer ${token.access_token}` };
    const base = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages`;
    const mailboxKey=this.mailboxKey(`microsoft_graph:${tenant}:${mailbox}`);
    const checkpoint=await this.checkpoint(mailboxKey);
    let initialSince=checkpoint ? checkpoint.initial_since : new Date(Date.now()-7*86_400_000);
    let next:string|null=checkpoint?.cursor??`${base}/delta?$select=id,receivedDateTime&$top=50`;
    while(next){
      if(!next.startsWith('https://graph.microsoft.com/'))throw new Error('Unexpected Microsoft paging address.');
      const response=await fetch(next,{headers,signal:AbortSignal.timeout(20_000)});
      if(response.status===410 || response.status===404){
        // An expired token requires a new sync. Preserve the prior lookback when available.
        initialSince=initialSince??new Date((checkpoint?.updated_at.getTime()??Date.now())-86_400_000);
        next=`${base}/delta?$select=id,receivedDateTime&$top=50`;
        await this.saveCheckpoint(mailboxKey,next,null,initialSince);
        throw new Error('Microsoft mailbox checkpoint expired; a new sync was scheduled.');
      }
      if(!response.ok)throw new Error('Microsoft mailbox list failed.');
      const page=await response.json() as {value?:Array<{id:string;receivedDateTime?:string;'@removed'?:unknown}>;'@odata.nextLink'?:string;'@odata.deltaLink'?:string};
      for(const message of page.value??[]){
        if(message['@removed'] || !message.id || initialSince && message.receivedDateTime && Date.parse(message.receivedDateTime)<initialSince.getTime())continue;
        const key=`microsoft_graph:${mailbox}:${message.id}`;
        if(await this.exists(key))continue;
        const raw=await fetch(`${base}/${encodeURIComponent(message.id)}/$value`,{headers,signal:AbortSignal.timeout(30_000)});
        if(raw.status===404)continue;
        if(!raw.ok||!raw.body)throw new Error('Microsoft mailbox message fetch failed.');
        const reader=raw.body.getReader();const chunks:Uint8Array[]=[];let size=0;
        while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;
          if(size>maxRawMessageBytes){await reader.cancel();break;}chunks.push(chunk.value);}
        if(size>maxRawMessageBytes)await this.flag(key,'Message exceeds 15 MB.');
        else await this.quarantine(key,Buffer.concat(chunks));
      }
      const link=page['@odata.nextLink']??page['@odata.deltaLink'];
      if(!link || !link.startsWith('https://graph.microsoft.com/'))throw new Error('Invalid Microsoft checkpoint.');
      const complete=Boolean(page['@odata.deltaLink']);
      await this.saveCheckpoint(mailboxKey,link,null,complete?null:initialSince);
      next=complete?null:link;
    }
  }

  private async exists(key: string): Promise<boolean> {
    const digest = createHash("sha256").update(key).digest("hex");
    const result = await this.database.query("SELECT 1 FROM inbound_mail_quarantine WHERE provider_key=$1", [digest]);
    return Boolean(result.rowCount);
  }

  private async flag(key: string, reason: string) {
    await this.database.query(`INSERT INTO inbound_mail_quarantine(provider_key,from_address,subject,body,received_at,review_error)
      VALUES($1,'Unavailable','Review in source mailbox','',now(),$2) ON CONFLICT(provider_key) DO NOTHING`,
      [createHash("sha256").update(key).digest("hex"), reason]);
  }

  private async quarantine(key: string, raw: Buffer) {
    if (await this.exists(key)) return;
    const parsed = await simpleParser(raw).catch(() => null);
    if (!parsed) return this.flag(key, "Message could not be parsed.");
    const from = parsed.from?.value[0]?.address?.trim().toLowerCase();
    if (!from || from.length > 320) return this.flag(key, "Missing or invalid sender.");
    const attachments = parsed.attachments.slice(0, maxAttachmentsPerUpload).filter((item) => item.content.length <= maxAttachmentBytes && isAttachmentTypeAllowed(item.contentType));
    if (attachments.length !== parsed.attachments.length || attachments.reduce((sum, item) => sum + item.content.length, 0) > maxAttachmentBytes)
      return this.flag(key, "Attachment type, count or size exceeds policy. Review the original message.");
    const digest = createHash("sha256").update(key).digest("hex");
    await this.database.query(`
      INSERT INTO inbound_mail_quarantine(provider_key,from_address,subject,body,attachments,received_at)
      VALUES($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT(provider_key) DO NOTHING
    `, [digest, from, (parsed.subject ?? "Email request").slice(0, 200), (parsed.text ?? "").trim().slice(0, 10_000), JSON.stringify(attachments.map((item) => ({ name: (item.filename ?? "attachment").slice(0, 255), contentType: item.contentType, base64: item.content.toString("base64") }))), parsed.date ?? new Date()]);
  }

  private async recordState(provider: Provider, status: "ok" | "failed", message: string | null) {
    await this.database.query(`INSERT INTO inbound_mail_poll_state(id,provider,status,checked_at,message) VALUES(1,$1,$2,now(),$3)
      ON CONFLICT(id) DO UPDATE SET provider=EXCLUDED.provider,status=EXCLUDED.status,checked_at=now(),message=EXCLUDED.message`, [provider, status, message]);
  }
}

function configuredProvider(): Provider | null {
  const value = process.env.INBOUND_MAIL_PROVIDER?.trim();
  return value === "gmail" || value === "imap" || value === "microsoft_graph" ? value : null;
}

function readSecret(key: "INBOUND_IMAP_PASSWORD" | "INBOUND_GRAPH_CLIENT_SECRET"): string {
  const encoded = process.env[`${key}_BASE64`];
  return encoded ? Buffer.from(encoded, "base64").toString("utf8") : process.env[key] ?? "";
}
