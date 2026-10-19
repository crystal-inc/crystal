import { afterEach, describe, expect, it } from 'vitest';
import {
  getClientHost,
  installClientHost,
  type ClientHost,
} from '@repo/product/platform';

function fakeHost(): ClientHost {
  return {
    navigation: {
      currentPath: () => '/',
      currentQuery: () => '',
      currentHash: () => '',
      replace: (_path: string) => {},
      push: () => {},
      back: () => {},
      forward: () => {},
      subscribe: () => () => {},
    },
    files: {
      save: async () => 'saved',
      pickFiles: async () => ({ status: 'cancelled' }),
    },
    renderer: {
      kind: 'wasm',
      load: async () => {
        throw new Error('Render core is unavailable in the registry test host');
      },
    },
    detachedRenderer: {
      createSession(): never {
        throw new Error(
          'Detached renderer is unavailable in the registry test host',
        );
      },
    },
    configureViewport: () => () => {},
    sessionCarrier: { kind: 'cookie' as const },
  };
}

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe('client host registry', () => {
  it('throws before a host is installed', () => {
    expect(() => getClientHost()).toThrow('Client host has not been installed');
  });

  it('returns the installed host and rejects a second installation', () => {
    const host = fakeHost();
    cleanup = installClientHost(host);

    expect(getClientHost()).toBe(host);
    expect(() => installClientHost(fakeHost())).toThrow(
      'Client host has already been installed',
    );
  });

  it('cleanup removes only the host installed by that call', () => {
    const firstCleanup = installClientHost(fakeHost());
    firstCleanup();
    const secondHost = fakeHost();
    cleanup = installClientHost(secondHost);

    firstCleanup();

    expect(getClientHost()).toBe(secondHost);
  });
});
