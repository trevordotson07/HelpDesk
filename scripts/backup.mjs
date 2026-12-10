#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdir, copyFile, readdir, readFile, writeFile, lstat, chmod, rmdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve, join, relative, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const temporaryDump = `/tmp/helpdesk-${randomUUID()}.dump`;
const temporarySql = `${temporaryDump}.sql`;
const [action, input, confirmation] = process.argv.slice(2);
function run(args) { const p = spawnSync('docker', args, { encoding: 'utf8' }); if (p.status !== 0) throw new Error(p.stderr || 'Docker command failed'); return p.stdout.trim(); }
async function hashes(root, dir = root) { const result = {}; for (const entry of await readdir(dir, {withFileTypes:true})) { const p = join(dir,entry.name); if (entry.isSymbolicLink()) throw new Error('Backup must not contain symbolic links'); if (entry.isDirectory()) Object.assign(result,await hashes(root,p)); else if (!entry.isFile()) throw new Error('Backup contains a special file'); else if (relative(root,p) !== 'manifest.json') { const hash=createHash('sha256'); for await (const chunk of createReadStream(p)) hash.update(chunk); result[relative(root,p)] = hash.digest('hex'); } } return result; }
async function verify(dir) { if (!(await lstat(dir)).isDirectory() || (await lstat(dir)).isSymbolicLink()) throw new Error('Backup root must be a real directory'); if (!(await lstat(join(dir,'attachments'))).isDirectory()) throw new Error('Attachment folder is missing'); const expected = JSON.parse(await readFile(join(dir,'manifest.json'),'utf8')); const actual = await hashes(dir); if (JSON.stringify(Object.entries(expected).sort()) !== JSON.stringify(Object.entries(actual).sort())) throw new Error('Backup verification failed: a file is missing or changed'); if (!actual['database.dump'] || !actual['.env']) throw new Error('Backup is incomplete'); return actual; }
let lockDir;
try {
 if (!['create','verify','restore'].includes(action)) throw new Error('Usage: node scripts/backup.mjs create [folder] | verify folder | restore folder --replace-current-data');
 const dir = resolve(input || join('backups',new Date().toISOString().replace(/[:.]/g,'-')));
 if (action === 'verify') { await verify(dir); console.log('Backup checksums verified.'); process.exit(0); }
 lockDir=resolve('.helpdesk-backup.lock');
 try { await mkdir(lockDir,{mode:0o700}); } catch (error) { lockDir=undefined; if(error.code==='EEXIST') throw new Error('Another backup or restore may be running. Check before removing .helpdesk-backup.lock.'); throw error; }
 if (action === 'restore') { await verify(dir); const key = value => value.split(/\r?\n/).find(line => line.startsWith('TOTP_ENCRYPTION_KEY='))?.trim() || ''; if (key(await readFile('.env','utf8')) !== key(await readFile(join(dir,'.env'),'utf8'))) throw new Error('The installation MFA encryption key differs from this backup. Restore the matching configuration first.'); if (confirmation !== '--replace-current-data') throw new Error('Restore replaces current data. Add --replace-current-data after checking the backup. Keep the matching .env and MFA encryption key.'); }
 const api = run(['compose','ps','-q','api']); const db = run(['compose','ps','-q','database']); if (!api || !db) throw new Error('Start HelpDesk before running this command.');
 if (action === 'create') { await mkdir(dirname(dir),{recursive:true,mode:0o700}); await mkdir(dir,{recursive:false,mode:0o700}); await mkdir(join(dir,'attachments')); await copyFile('.env',join(dir,'.env')); await chmod(join(dir,'.env'),0o600); }
 let safeToStart = action === 'create';
 try {
  run(['compose','stop','api','web']);
  if (action === 'create') { run(['exec',db,'pg_dump','-U','helpdesk','-d','helpdesk','-Fc','-f',temporaryDump]); run(['cp',`${db}:${temporaryDump}`,join(dir,'database.dump')]); run(['cp',`${api}:/var/lib/helpdesk/attachments/.`,join(dir,'attachments')]); await writeFile(join(dir,'manifest.json'),JSON.stringify(await hashes(dir),null,2),{mode:0o600}); await verify(dir); }
  else { run(['cp',join(dir,'database.dump'),`${db}:${temporaryDump}`]); run(['exec',db,'pg_restore','--exit-on-error','--no-owner','--no-privileges','--schema=public','--file',temporarySql,temporaryDump]); run(['exec',db,'psql','-X','--single-transaction','-v','ON_ERROR_STOP=1','-U','helpdesk','-d','helpdesk','-c','DROP SCHEMA public CASCADE; CREATE SCHEMA public;','-f',temporarySql]); run(['run','--rm','--volumes-from',api,'--user','root','--entrypoint','sh','node:24-bookworm-slim','-c','find /var/lib/helpdesk/attachments -mindepth 1 -delete']); run(['cp',`${join(dir,'attachments')}/.`,`${api}:/var/lib/helpdesk/attachments/`]); run(['run','--rm','--volumes-from',api,'--user','root','--entrypoint','sh','node:24-bookworm-slim','-c','chown -R node:node /var/lib/helpdesk/attachments']); safeToStart = true; }
 } finally { try { run(['exec',db,'rm','-f',temporaryDump,temporarySql]); } finally { if (safeToStart) run(['compose','start','api','web']); else console.error('Restore failed. Services remain stopped so incomplete data is not exposed.'); } }
 console.log(`${action === 'create' ? 'Backup created and verified' : 'Backup restored'}: ${dir}`);
} catch (error) { console.error(error.message); process.exitCode=1; }
finally { if(lockDir) await rmdir(lockDir).catch(error=>{ console.error(`Could not remove maintenance lock: ${error.message}`); process.exitCode=1; }); }
