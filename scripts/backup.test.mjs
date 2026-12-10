import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const script=resolve('scripts/backup.mjs');
test('backup CLI creates/verifies fixtures, detects tampering, and keeps failed restore offline',async()=>{
 const root=await mkdtemp(join(tmpdir(),'helpdesk-backup-test-'));const bin=join(root,'bin');await mkdir(bin);
 await writeFile(join(root,'.env'),'TOTP_ENCRYPTION_KEY=test-only-key\n');
 await writeFile(join(bin,'docker'),`#!/usr/bin/env node
const fs=require('node:fs');const path=require('node:path');const a=process.argv.slice(2);fs.appendFileSync('calls.log',JSON.stringify(a)+'\\n');
if(a[0]==='compose'&&a[1]==='ps'){console.log(a.at(-1)+'-fixture');}
if(a[0]==='cp'&&a[1].startsWith('database-fixture:'))fs.writeFileSync(a[2],'fixture-dump');
if(a[0]==='cp'&&a[1].startsWith('api-fixture:'))fs.writeFileSync(path.join(a[2],'example.txt'),'fixture attachment');
if(a.includes('pg_restore')&&process.env.FAIL_RESTORE==='1')process.exit(2);
if(a.includes('psql')&&process.env.FAIL_APPLY==='1')process.exit(2);
`,{mode:0o700});
 const run=(args,extra={})=>spawnSync(process.execPath,[script,...args],{cwd:root,encoding:'utf8',env:{...process.env,PATH:bin+':'+process.env.PATH,...extra}});
 try{
  assert.equal(run(['create','backups/sample']).status,0);
  assert.equal(run(['verify','backups/sample']).status,0);
  await mkdir(join(root,'.helpdesk-backup.lock'));
  assert.notEqual(run(['create','backups/blocked']).status,0);
  await rm(join(root,'.helpdesk-backup.lock'),{recursive:true});
  let calls=(await readFile(join(root,'calls.log'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(calls.some(a=>a.join(' ')==='compose stop api web'));assert.ok(calls.some(a=>a.join(' ')==='compose start api web'));
  await writeFile(join(root,'calls.log'),'');
  const failed=run(['restore','backups/sample','--replace-current-data'],{FAIL_RESTORE:'1'});assert.notEqual(failed.status,0);
  calls=(await readFile(join(root,'calls.log'),'utf8')).trim().split('\n').map(JSON.parse);assert.ok(!calls.some(a=>a.join(' ')==='compose start api web'));
  await writeFile(join(root,'calls.log'),'');
  assert.notEqual(run(['restore','backups/sample','--replace-current-data'],{FAIL_APPLY:'1'}).status,0);
  calls=(await readFile(join(root,'calls.log'),'utf8')).trim().split('\n').map(JSON.parse);
  const apply=calls.find(a=>a.includes('psql'));assert.ok(apply.includes('--single-transaction'));assert.ok(apply.includes('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'));
  assert.ok(!calls.some(a=>a.join(' ')==='compose start api web'));
  await writeFile(join(root,'calls.log'),'');
  assert.equal(run(['restore','backups/sample','--replace-current-data']).status,0);
  calls=(await readFile(join(root,'calls.log'),'utf8')).trim().split('\n').map(JSON.parse);
  const stopIndex=calls.findIndex(a=>a.join(' ')==='compose stop api web');
  const restoreIndex=calls.findIndex(a=>a.includes('psql'));
  const copyIndex=calls.findIndex(a=>a[0]==='cp'&&a[2]==='api-fixture:/var/lib/helpdesk/attachments/');
  const startIndex=calls.findIndex(a=>a.join(' ')==='compose start api web');
  assert.ok(stopIndex>=0 && stopIndex<restoreIndex && restoreIndex<copyIndex && copyIndex<startIndex);
  await writeFile(join(root,'calls.log'),'');
  await writeFile(join(root,'.env'),'TOTP_ENCRYPTION_KEY=different-key\n');
  assert.notEqual(run(['restore','backups/sample','--replace-current-data']).status,0);
  assert.equal(await readFile(join(root,'calls.log'),'utf8'),'');
  await writeFile(join(root,'backups/sample/attachments/example.txt'),'tampered');
  assert.notEqual(run(['verify','backups/sample']).status,0);
 }finally{await rm(root,{recursive:true,force:true});}
});
