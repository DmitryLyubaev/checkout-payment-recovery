import { startWslKeepalive } from './wsl-keepalive.ts';

/** Vitest globalSetup; the returned function is its teardown. */
export default async function setup(): Promise<() => Promise<void>> {
  return startWslKeepalive();
}
