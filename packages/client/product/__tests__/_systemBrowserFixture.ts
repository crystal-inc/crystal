import { vi } from 'vitest';
import { getClientHost } from '@/platform/clientHostRegistry';

/** I/O-only fixture: web links leave the app for the system browser. */
export function installSystemBrowserFixture(client = getClientHost()) {
  const previous = client.browser;
  const openExternal = vi.fn(async () => {});
  client.browser = { openExternal };
  return {
    openExternal,
    restore() {
      client.browser = previous;
    },
  };
}
