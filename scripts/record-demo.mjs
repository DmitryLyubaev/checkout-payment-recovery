import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const run = spawnSync(
  process.execPath,
  ['node_modules/@playwright/test/cli.js', 'test', '-c', 'playwright.demo.config.ts'],
  { stdio: 'inherit' },
);
if (run.status !== 0) process.exit(run.status ?? 1);

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (p.endsWith('.webm')) yield p;
  }
}

const newest = [...walk('test-results')].sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!newest) {
  console.error('No .webm found in test-results/');
  process.exit(1);
}
mkdirSync('evidence', { recursive: true });
copyFileSync(newest, 'evidence/demo.webm');
console.log(`Copied ${newest} -> evidence/demo.webm`);
