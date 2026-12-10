import { Body, ConflictException, Controller, Get, Post, BadRequestException, ForbiddenException, ServiceUnavailableException, Logger, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Client } from 'ldapts';
import type { AuthUser } from './auth.types.js';
import { hasPermission } from './permissions.js';
import { DatabaseService } from '../database/database.service.js';

type DirectoryPerson = { directoryId: string; groups: string[]; email: string; name: string };

function directoryRoleMapping(): Record<string, string[]> {
  const raw: unknown = JSON.parse(process.env.LDAP_GROUP_ROLE_MAP || '{}');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Directory role map must be an object.');
  const mapping = Object.fromEntries(Object.entries(raw).map(([group, roles]) => [group.toLowerCase(), roles])) as Record<string, string[]>;
  for (const roles of Object.values(mapping)) if (!Array.isArray(roles) || roles.some(role => !['requester','agent'].includes(role))) throw new Error('Only requester and agent mappings are permitted.');
  return mapping;
}

function directoryPeople(entries: Array<Record<string, unknown> & { dn:string }>): DirectoryPerson[] {
  const emailAttribute = process.env.LDAP_EMAIL_ATTRIBUTE || 'mail';
  const nameAttribute = process.env.LDAP_NAME_ATTRIBUTE || 'displayName';
  return entries.map(entry => ({
    directoryId: entry.dn.toLowerCase(),
    groups: Array.isArray(entry.memberOf) ? entry.memberOf.map(String) : [String(entry.memberOf || '')],
    email: String(entry[emailAttribute] || '').trim().toLowerCase(),
    name: String(entry[nameAttribute] || '').trim().slice(0,100),
  })).filter(person => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email) && person.email.length <= 254);
}

export function calculateDirectoryPreview(people: DirectoryPerson[], managedAccounts: Array<{directory_id:string;user_id:string;email:string;display_name:string;is_active:boolean;roles:string[]}>, mapping:Record<string,string[]>, existingEmails: string[] = []) {
  const byDirectoryId = new Map(people.map(person => [person.directoryId, person]));
  const managed = new Set(managedAccounts.map(account => account.directory_id));
  const existing = new Set(existingEmails.map(email => email.trim().normalize('NFC').toLowerCase()));
  const seenEmails = new Set<string>();
  const duplicateEmails = new Set<string>();
  for (const person of people) { if(seenEmails.has(person.email)) duplicateEmails.add(person.email); seenEmails.add(person.email); }
  const newAccounts = people.filter(person => !managed.has(person.directoryId) && !duplicateEmails.has(person.email) && !existing.has(person.email)).map(person => ({email:person.email,name:person.name||person.email.split('@')[0]}));
  const existingAccounts = people.filter(person => !managed.has(person.directoryId) && !duplicateEmails.has(person.email) && existing.has(person.email)).map(person => ({email:person.email,name:person.name||person.email.split('@')[0]}));
  const emailChanges = managedAccounts.flatMap(account => {
    const person = byDirectoryId.get(account.directory_id);
    if (!person || account.email.trim().normalize('NFC').toLowerCase() === person.email.normalize('NFC')) return [];
    return [{userId:account.user_id,name:account.display_name,currentEmail:account.email,directoryEmail:person.email}];
  });
  const roleChanges = managedAccounts.flatMap(account => {
    const person = byDirectoryId.get(account.directory_id);
    if(!person || account.email.trim().normalize('NFC').toLowerCase() !== person.email.normalize('NFC')) return [];
    const expectedRoles=[...new Set(person.groups.flatMap(group=>mapping[group.toLowerCase()]||[]))];
    const rolesToAdd=expectedRoles.filter(role=>!account.roles.includes(role));
    // The baseline requester role is retained. Agent removal is only surfaced as a review candidate.
    const rolesToRemove=account.roles.includes('agent')&&!expectedRoles.includes('agent')?['agent']:[];
    return rolesToAdd.length||rolesToRemove.length?[{userId:account.user_id,email:account.email,name:account.display_name,rolesToAdd,rolesToRemove}]:[];
  });
  const deactivationCandidates=managedAccounts.filter(account=>account.is_active&&!byDirectoryId.has(account.directory_id)).map(account=>({userId:account.user_id,email:account.email,name:account.display_name}));
  return {scanned:people.length,newAccounts,existingAccounts,emailChanges,roleChanges,deactivationCandidates,duplicateEmails:[...duplicateEmails]};
}

@Controller('admin/directory')
export class DirectoryController implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  onModuleInit() { const minutes = Number(process.env.LDAP_SYNC_INTERVAL_MINUTES || 0); if (Number.isFinite(minutes) && minutes >= 5) { this.timer = setInterval(() => { if (!this.running) void this.runSync().catch(() => Logger.warn("Scheduled directory sync failed. Check directory configuration.", "DirectorySync")); }, minutes * 60000); this.timer.unref(); } }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  constructor(private readonly database: DatabaseService) {}
  private authorize(user: AuthUser) { if (!hasPermission(user, 'admin.people')) throw new ForbiddenException('Administrator account-management permission is required.'); }
  @Get()
  config(@CurrentUser() user: AuthUser) { this.authorize(user); return { configured: Boolean(process.env.LDAP_URL && process.env.LDAP_BIND_DN && process.env.LDAP_BIND_PASSWORD && process.env.LDAP_BASE_DN), baseDn: process.env.LDAP_BASE_DN || '', filter: process.env.LDAP_FILTER || '(objectClass=person)' }; }
  @Post('sync')
  async sync(@CurrentUser() user: AuthUser) {
    this.authorize(user);
    return this.runSync();
  }
  @Post('preview')
  async preview(@CurrentUser() user: AuthUser) {
    this.authorize(user);
    if (this.running) throw new ServiceUnavailableException('Directory synchronization is already running.');
    const url=process.env.LDAP_URL||'';
    if(!url.startsWith('ldaps://')||!process.env.LDAP_BIND_DN||!process.env.LDAP_BIND_PASSWORD||!process.env.LDAP_BASE_DN)throw new ServiceUnavailableException('Configure LDAPS and directory credentials on the server first.');
    const client=new Client({url,timeout:15000,connectTimeout:10000,tlsOptions:{rejectUnauthorized:true}});
    this.running=true;
    try {
      await client.bind(process.env.LDAP_BIND_DN,process.env.LDAP_BIND_PASSWORD);
      const entries:Array<Record<string,unknown>&{dn:string}>=[];
      for await(const page of client.searchPaginated(process.env.LDAP_BASE_DN,{scope:'sub',filter:process.env.LDAP_FILTER||'(objectClass=person)',attributes:[process.env.LDAP_EMAIL_ATTRIBUTE||'mail',process.env.LDAP_NAME_ATTRIBUTE||'displayName','memberOf'],paged:{pageSize:200}})){
        entries.push(...page.searchEntries);
        if(entries.length>1000)throw new ServiceUnavailableException('Directory search returned more than 1,000 entries. Narrow the search filter before reviewing changes.');
      }
      const people=directoryPeople(entries);
      const [managedResult,accountResult]=await Promise.all([this.database.query<{directory_id:string;user_id:string;email:string;display_name:string;is_active:boolean;roles:string[]}>(`
        SELECT d.directory_id,u.id AS user_id,u.email,u.display_name,u.is_active,
          COALESCE(array_agg(role.key) FILTER (WHERE role.key IS NOT NULL),'{}') AS roles
        FROM directory_accounts d JOIN users u ON u.id=d.user_id
        LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles role ON role.id=ur.role_id
        GROUP BY d.directory_id,u.id,u.email,u.display_name,u.is_active ORDER BY u.email
      `),this.database.query<{email:string}>('SELECT lower(email) AS email FROM users')]);
      const managed=managedResult.rows;
      return {...calculateDirectoryPreview(people,managed,directoryRoleMapping(),accountResult.rows.map(account=>account.email)),managedAccounts:managed.length,message:'Preview only. No accounts, roles, or directory links were changed.'};
    } catch(error){if(error instanceof ServiceUnavailableException)throw error;throw new ServiceUnavailableException('Directory preview failed. Check the LDAPS certificate, bind credentials, base DN, and search filter. No credentials are returned to the browser.');}
    finally{this.running=false;await client.unbind().catch(()=>undefined);}
  }
  @Post('approve-email')
  async approveEmail(@CurrentUser() actor:AuthUser,@Body() body:unknown) {
    this.authorize(actor);
    if(!body || typeof body!=='object')throw new BadRequestException('Review the email change first.');
    const input=body as Record<string,unknown>;
    if(typeof input.userId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.userId)||typeof input.currentEmail!=='string'||typeof input.directoryEmail!=='string'||input.confirm!==true)throw new BadRequestException('Review and confirm the email change.');
    return this.database.transaction(async db=>{
      await db.query('SELECT pg_advisory_xact_lock(831204799)');
      const result=await db.query<{email:string;pending_email:string|null;pending_current_email:string|null}>('SELECT u.email,d.pending_email,d.pending_current_email FROM directory_accounts d JOIN users u ON u.id=d.user_id WHERE u.id=$1 AND d.pending_observed_at>now()-interval \'15 minutes\' FOR UPDATE OF u,d',[input.userId]);
      const row=result.rows[0];
      if(!row||row.email!==input.currentEmail||row.pending_current_email!==input.currentEmail||row.pending_email!==input.directoryEmail)throw new ConflictException('This review is out of date. Run directory import again.');
      const collision=await db.query('SELECT 1 FROM users WHERE lower(email)=lower($1) AND id<>$2',[row.pending_email,input.userId]);
      if(collision.rowCount)throw new ConflictException('Another account already uses the directory email.');
      try { await db.query('UPDATE users SET email=$2,email_verified=false,updated_at=now() WHERE id=$1',[input.userId,row.pending_email]); }
      catch(error){if((error as {code?:string}).code==='23505')throw new ConflictException('Another account already uses the directory email.');throw error;}
      await db.query('DELETE FROM user_sessions WHERE user_id=$1',[input.userId]);
      await db.query('UPDATE password_reset_tokens SET invalidated_at=now() WHERE user_id=$1 AND used_at IS NULL AND invalidated_at IS NULL',[input.userId]);
      await db.query('UPDATE directory_accounts SET pending_email=NULL,pending_current_email=NULL,pending_observed_at=NULL WHERE user_id=$1',[input.userId]);
      await db.query("INSERT INTO admin_audit_log(actor_id,event_key,entity_type,entity_id,details) VALUES($1,'directory_email_approved','user',$2,$3::jsonb)",[actor.id,input.userId,JSON.stringify({previousEmail:row.email,newEmail:row.pending_email})]);
      return {ok:true};
    });
  }
  private async runSync() {
    if (this.running) throw new ServiceUnavailableException("Directory synchronization is already running.");
    const url = process.env.LDAP_URL || '';
    if (!url.startsWith('ldaps://') || !process.env.LDAP_BIND_DN || !process.env.LDAP_BIND_PASSWORD || !process.env.LDAP_BASE_DN) throw new ServiceUnavailableException('Configure LDAPS and directory credentials on the server first.');
    const client = new Client({ url, timeout: 15000, connectTimeout: 10000, tlsOptions: { rejectUnauthorized: true } });
    this.running = true;
    try {
      await client.bind(process.env.LDAP_BIND_DN, process.env.LDAP_BIND_PASSWORD);
      const emailAttribute = process.env.LDAP_EMAIL_ATTRIBUTE || 'mail';
      const nameAttribute = process.env.LDAP_NAME_ATTRIBUTE || 'displayName';
      const searchEntries: Array<Record<string, unknown> & {dn:string}> = [];
      for await (const page of client.searchPaginated(process.env.LDAP_BASE_DN, { scope: 'sub', filter: process.env.LDAP_FILTER || '(objectClass=person)', attributes: [emailAttribute,nameAttribute,'memberOf'], paged: {pageSize: 200} })) {
        searchEntries.push(...page.searchEntries);
        if (searchEntries.length > 1000) throw new ServiceUnavailableException('Directory search returned more than 1,000 entries. Narrow the search filter before importing.');
      }
      const people = searchEntries.map(entry => ({ directoryId: entry.dn.toLowerCase(), groups: Array.isArray(entry.memberOf) ? entry.memberOf.map(String) : [String(entry.memberOf || '')], email: String(entry[emailAttribute] || '').trim().toLowerCase(), name: String(entry[nameAttribute] || '').trim().slice(0,100) })).filter(person => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email) && person.email.length <= 254);
      const created = await this.database.transaction(async db => {
        await db.query('SELECT pg_advisory_xact_lock(831204799)');
        let count = 0;
        let updated = 0;
        let emailChanges = 0;
        const accountsNeedingReview: Array<{userId:string;currentEmail:string;directoryEmail:string}> = [];
        const mapping = directoryRoleMapping();
        await db.query('UPDATE directory_accounts SET pending_email=NULL,pending_current_email=NULL,pending_observed_at=NULL WHERE pending_email IS NOT NULL');
        for (const person of people) {
          const managed = await db.query<{user_id:string;email:string}>('SELECT directory_accounts.user_id,users.email FROM directory_accounts JOIN users ON users.id=directory_accounts.user_id WHERE directory_accounts.directory_id=$1',[person.directoryId]);
          if (managed.rows[0] && managed.rows[0].email.trim().normalize('NFC').toLowerCase() !== person.email.normalize('NFC')) { emailChanges++; accountsNeedingReview.push({userId:managed.rows[0].user_id,currentEmail:managed.rows[0].email,directoryEmail:person.email}); await db.query('UPDATE directory_accounts SET pending_email=$2,pending_current_email=$3,pending_observed_at=now() WHERE directory_id=$1',[person.directoryId,person.email,managed.rows[0].email]); continue; }
          if (managed.rows[0]) {
            await db.query('UPDATE users SET display_name=$2, updated_at=now() WHERE id=$1',[managed.rows[0].user_id,person.name || person.email.split('@')[0]]);
            await db.query('UPDATE directory_accounts SET synced_at=now(),pending_email=NULL,pending_current_email=NULL,pending_observed_at=NULL WHERE directory_id=$1',[person.directoryId]);
            updated++;
          }
          const result = managed.rows[0] ? {rows: [] as {id:string}[]} : await db.query<{id:string}>(`INSERT INTO users (email,display_name,password_hash,is_active,email_verified,must_change_password) SELECT $1,$2,NULL,true,false,false WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(email)=lower($1)) ON CONFLICT DO NOTHING RETURNING id`,[person.email,person.name || person.email.split('@')[0]]);
          if (result.rows[0]) { await db.query(`INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE key='requester'`,[result.rows[0].id]); await db.query('INSERT INTO directory_accounts(directory_id,user_id) VALUES($1,$2)',[person.directoryId,result.rows[0].id]); count++; }
          const userId = managed.rows[0]?.user_id || result.rows[0]?.id;
          if (userId) {
            const roles = [...new Set(person.groups.flatMap(group => mapping[group.toLowerCase()] || []))];
            if (roles.includes('agent')) await db.query('INSERT INTO team_memberships(user_id,team_id) SELECT $1,id FROM teams WHERE is_default=true AND is_active=true ON CONFLICT DO NOTHING',[userId]);
            if (roles.length) await db.query('INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE key=ANY($2::text[]) ON CONFLICT DO NOTHING',[userId,roles]);
          }
        }
        return {created: count, updated, emailChanges, accountsNeedingReview};
      });
      return { ...created, scanned: searchEntries.length, skipped: searchEntries.length - created.created - created.updated, message: `New requester accounts imported. Existing accounts and permissions were preserved. ${created.emailChanges ? `${created.emailChanges} managed account(s) have a changed email and were skipped for administrator review. ` : ''}Imported users can use password reset to set a local password.` };
    } catch (error) { if (error instanceof ServiceUnavailableException) throw error; throw new ServiceUnavailableException('Directory sync failed. Check the LDAPS certificate, bind credentials, base DN, and search filter. No credentials are returned to the browser.'); }
    finally { this.running = false; await client.unbind().catch(() => undefined); }
  }
}
