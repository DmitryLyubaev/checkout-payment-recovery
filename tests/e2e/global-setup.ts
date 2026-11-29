import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * On the owner's Windows machine Docker lives only in WSL, and WSL idle-stops the Postgres container
 * during long runs. Start the database and hold a WSL session open for the run. Elsewhere (Linux, CI,
 * or a native docker) this does nothing. The returned function is Playwright's global teardown.
 */
export default async function globalSetup(): Promise<(() => Promise<void>) | undefined> {
  if (process.platform !== 'win32') return undefined;
  const native = spawnSync('docker', ['version'], { stdio: 'ignore' });
  if (!native.error && native.status === 0) return undefined;

  const up = spawnSync(process.execPath, ['scripts/db-up.mjs'], { stdio: 'inherit', cwd: root });
  if (up.status !== 0) throw new Error('db:up failed in e2e global setup');

  const keepalive = spawn('wsl.exe', ['-e', 'sleep', '3600'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  keepalive.unref();
  const pid = keepalive.pid;
  return async () => {
    if (pid) spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  };
}
