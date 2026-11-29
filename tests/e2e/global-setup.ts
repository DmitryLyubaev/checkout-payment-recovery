import { startWslKeepalive } from '../support/wsl-keepalive.ts';

/** Playwright global setup; the returned function is its global teardown. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  return startWslKeepalive();
}
