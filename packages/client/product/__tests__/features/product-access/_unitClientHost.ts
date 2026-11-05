import { afterAll, beforeAll } from 'vitest';
import { installClientHost, type ClientHost } from '@/platform';

/**
 * Unit tests of the service composition run without the DOM project's host. The
 * composition reads optional capabilities off the host (the on-device agent), so it
 * needs one installed: an empty host offers none of them.
 */
export function installEmptyClientHost(): void {
  let uninstall: (() => void) | undefined;
  beforeAll(() => {
    uninstall = installClientHost({} as ClientHost);
  });
  afterAll(() => uninstall?.());
}
