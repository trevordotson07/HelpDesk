import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from 'ldapts';
import { calculateDirectoryPreview, DirectoryController } from '../src/auth/directory.controller.js';
import type { DatabaseService } from '../src/database/database.service.js';

test('a custom account manager can inspect directory configuration, while unrelated custom roles cannot',()=>{
 const controller=new DirectoryController({} as DatabaseService);
 const manager={roles:['custom'],permissions:['admin.people']};
 assert.equal(typeof controller.config(manager as never).configured,'boolean');
 assert.throws(()=>controller.config({roles:['custom'],permissions:['tickets.view_own']} as never),/Administrator/);
});

// Exercise the real synchronization transaction while replacing only LDAP and database I/O.
test('directory preserves managed identity when email changes and applies case-insensitive safe role mappings', async () => {
 const original = {bind:Client.prototype.bind,searchPaginated:Client.prototype.searchPaginated,unbind:Client.prototype.unbind};
 const names=['LDAP_URL','LDAP_BIND_DN','LDAP_BIND_PASSWORD','LDAP_BASE_DN','LDAP_GROUP_ROLE_MAP'] as const;
 const previous=Object.fromEntries(names.map(key=>[key,process.env[key]]));
 Object.assign(process.env,{LDAP_URL:'ldaps://directory.example.org',LDAP_BIND_DN:'reader',LDAP_BIND_PASSWORD:'private',LDAP_BASE_DN:'dc=example,dc=org',LDAP_GROUP_ROLE_MAP:JSON.stringify({'CN=IT':['agent']})});
 Client.prototype.bind=async()=>{};
 Client.prototype.unbind=async()=>{};
 Client.prototype.searchPaginated=async function*(){yield {searchEntries:[{dn:'CN=Existing',mail:'same@example.org',displayName:'Updated name',memberOf:['cn=it']},{dn:'CN=Changed',mail:'changed@example.org',displayName:'Different email',memberOf:['cn=it']},{dn:'CN=Duplicate',mail:'duplicate@example.org',displayName:'Existing local'}],searchReferences:[]} as never;};
 const calls:Array<{sql:string;params:unknown[]}>=[];
 const database={transaction:async(fn:(db:unknown)=>unknown)=>fn({query:async(sql:string,params:unknown[]=[])=>{
  calls.push({sql,params});
  if(sql.includes('FROM directory_accounts JOIN users'))return {rows:params[0]==='cn=existing'?[{user_id:'managed',email:'same@example.org'}]:params[0]==='cn=changed'?[{user_id:'changed',email:'old@example.org'}]:[]};
  return {rows:[]};
 }})} as unknown as DatabaseService;
 try {
  const controller=new DirectoryController(database);
  const result=await controller.sync({roles:['admin']} as never);
  assert.equal(result.updated,1);assert.equal(result.created,0);
  assert.equal(result.emailChanges,1);
  assert.deepEqual(result.accountsNeedingReview,[{userId:'changed',currentEmail:'old@example.org',directoryEmail:'changed@example.org'}]);
  assert.equal(calls.filter(call=>call.sql.includes('INSERT INTO users')).length,1);
  assert.ok(calls.some(call=>call.sql.includes('UPDATE users')&&call.params[0]==='managed'));
  assert.ok(calls.some(call=>call.sql.includes('ANY($2')&&JSON.stringify(call.params[1])==='["agent"]'));
  assert.ok(!calls.some(call=>call.params[0]==='changed' && (call.sql.includes('UPDATE users') || call.sql.includes('INSERT INTO user_roles') || call.sql.includes('INSERT INTO team_memberships'))));
  assert.ok(!calls.some(call=>call.sql.includes('DELETE')||call.sql.includes('is_active=false')));
  await assert.rejects(()=>controller.sync({roles:['requester']} as never),/Administrator/);
  process.env.LDAP_GROUP_ROLE_MAP='{"cn=it":["admin"]}';
  await assert.rejects(()=>controller.sync({roles:['admin']} as never),/Directory sync failed/);
 } finally {Object.assign(Client.prototype,original);for(const key of names){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}
});

test('directory rejects more than 1000 entries before changing accounts', async () => {
 const original={bind:Client.prototype.bind,searchPaginated:Client.prototype.searchPaginated,unbind:Client.prototype.unbind};
 const keys=['LDAP_URL','LDAP_BIND_DN','LDAP_BIND_PASSWORD','LDAP_BASE_DN'] as const;
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 Object.assign(process.env,{LDAP_URL:'ldaps://directory.example.org',LDAP_BIND_DN:'reader',LDAP_BIND_PASSWORD:'private',LDAP_BASE_DN:'dc=example,dc=org'});
 Client.prototype.bind=async()=>{};
 Client.prototype.unbind=async()=>{};
 Client.prototype.searchPaginated=async function*(){for(let page=0;page<6;page++)yield {searchEntries:Array.from({length:200},(_,i)=>({dn:`cn=${page*200+i}`,mail:`user${page*200+i}@example.org`})),searchReferences:[]} as never;};
 let transactions=0;
 const db={transaction:async()=>{transactions++;}} as unknown as DatabaseService;
 try {await assert.rejects(new DirectoryController(db).sync({roles:['admin']} as never),/more than 1,000/);assert.equal(transactions,0);}
 finally {Object.assign(Client.prototype,original);for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}
});

test('directory preview shows role changes and missing accounts without applying changes', async () => {
 const preview=calculateDirectoryPreview([
  {directoryId:'cn=managed',groups:['cn=staff'],email:'staff@example.org',name:'Staff User'},
  {directoryId:'cn=changed-email',groups:['cn=staff'],email:'new-address@example.org',name:'Changed Email'},
  {directoryId:'cn=new',groups:['cn=staff'],email:'new@example.org',name:'New User'},
  {directoryId:'cn=existing-local',groups:[],email:'existing-local@example.org',name:'Existing Local User'},
  {directoryId:'cn=duplicate-one',groups:[],email:'duplicate@example.org',name:'One'},
  {directoryId:'cn=duplicate-two',groups:[],email:'duplicate@example.org',name:'Two'},
 ],[
  {directory_id:'cn=managed',user_id:'user-1',email:'staff@example.org',display_name:'Staff User',is_active:true,roles:['requester','agent']},
  {directory_id:'cn=changed-email',user_id:'user-4',email:'old-address@example.org',display_name:'Changed Email',is_active:true,roles:['requester']},
  {directory_id:'cn=missing',user_id:'user-2',email:'missing@example.org',display_name:'Missing User',is_active:true,roles:['requester']},
  {directory_id:'cn=inactive',user_id:'user-3',email:'inactive@example.org',display_name:'Inactive User',is_active:false,roles:['requester']},
 ],{'cn=staff':['requester']},['existing-local@example.org']);
 assert.equal(preview.scanned,6);
 assert.deepEqual(preview.newAccounts,[{email:'new@example.org',name:'New User'}]);
 assert.deepEqual(preview.existingAccounts,[{email:'existing-local@example.org',name:'Existing Local User'}]);
 assert.deepEqual(preview.emailChanges,[{userId:'user-4',name:'Changed Email',currentEmail:'old-address@example.org',directoryEmail:'new-address@example.org'}]);
 assert.deepEqual(preview.roleChanges,[{userId:'user-1',email:'staff@example.org',name:'Staff User',rolesToAdd:[],rolesToRemove:['agent']}]);
 assert.deepEqual(preview.deactivationCandidates,[{userId:'user-2',email:'missing@example.org',name:'Missing User'}]);
 assert.deepEqual(preview.duplicateEmails,['duplicate@example.org']);
});

test('directory preview endpoint only reads directory and account data', async () => {
 const original={bind:Client.prototype.bind,searchPaginated:Client.prototype.searchPaginated,unbind:Client.prototype.unbind};
 const names=['LDAP_URL','LDAP_BIND_DN','LDAP_BIND_PASSWORD','LDAP_BASE_DN','LDAP_GROUP_ROLE_MAP'] as const;
 const previous=Object.fromEntries(names.map(key=>[key,process.env[key]]));
 Object.assign(process.env,{LDAP_URL:'ldaps://directory.example.org',LDAP_BIND_DN:'reader',LDAP_BIND_PASSWORD:'secret',LDAP_BASE_DN:'dc=example,dc=org',LDAP_GROUP_ROLE_MAP:'{"cn=staff":["agent"]}'});
 Client.prototype.bind=async()=>{};
 Client.prototype.unbind=async()=>{};
 Client.prototype.searchPaginated=async function*(){yield {searchEntries:[{dn:'CN=New',mail:'new@example.org',displayName:'New User',memberOf:['cn=staff']}],searchReferences:[]} as never;};
 const calls:string[]=[];
 const db={query:async(sql:string)=>{calls.push(sql);return sql.includes('SELECT lower(email)')?{rows:[{email:'old@example.org'}]}:{rows:[{directory_id:'cn=gone',user_id:'u1',email:'gone@example.org',display_name:'Gone User',is_active:true,roles:['requester']}]};}} as unknown as DatabaseService;
 try {
  const result=await new DirectoryController(db).preview({roles:['admin']} as never);
  assert.equal(result.newAccounts.length,1);assert.equal(result.deactivationCandidates.length,1);
  assert.match(result.message,/Preview only/);
  assert.equal(calls.length,2);assert.ok(calls.some(sql=>sql.includes('FROM directory_accounts')));assert.ok(calls.some(sql=>sql.includes('SELECT lower(email)')));
  await assert.rejects(()=>new DirectoryController(db).preview({roles:['requester']} as never),/Administrator/);
 } finally {Object.assign(Client.prototype,original);for(const key of names){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}}
});
