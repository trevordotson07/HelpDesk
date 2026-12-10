import { spawn } from 'node:child_process';

// Use the TypeScript compiler so Nest receives design:paramtypes metadata.
// Restart only after an entire successful compile, never on partially emitted files.
const compiler = spawn(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'tsc', '-p', 'tsconfig.json', '--watch', '--pretty', 'false', '--preserveWatchOutput'], { env: { ...process.env, TSC_WATCHFILE: process.env.TSC_WATCHFILE || 'DynamicPriorityPolling', TSC_WATCHDIRECTORY: process.env.TSC_WATCHDIRECTORY || 'FixedPollingInterval' }, stdio: ['inherit', 'pipe', 'inherit'], shell: process.platform === 'win32' });
let server;
let buffer = '';
let stopping = false;
let restartQueue = Promise.resolve();
async function stopServer() {
  const child = server;
  server = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    timer.unref();
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGTERM');
  });
}
compiler.stdout.on('data', chunk => {
  process.stdout.write(chunk);
  buffer += chunk.toString();
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() || '';
  for (const line of lines) {
    const result = /Found (\d+) errors?\. Watching for file changes\./.exec(line);
    if (!result) continue;
    restartQueue = restartQueue.then(async () => {
      await stopServer();
      if (result[1] === '0' && !stopping) {
        server = spawn(process.execPath, ['--enable-source-maps', 'dist/main.js'], { stdio: 'inherit' });
        server.on('error', error => console.error('Development API failed to start:', error.message));
      }
    });
  }
});
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  compiler.kill('SIGTERM');
  await restartQueue;
  await stopServer();
  process.exit(code);
}
compiler.on('error', error => { console.error('TypeScript watcher failed:', error.message); void shutdown(1); });
compiler.on('exit', code => { if (!stopping) void shutdown(code || 1); });
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
