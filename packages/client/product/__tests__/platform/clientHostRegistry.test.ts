import { afterEach, describe, expect, it } from 'vitest';
import {
  getClientHost,
  installClientHost,
  type ClientHost,
} from '@repo/product/platform';

function fakeHost(runtime: ClientHost['runtime'] = 'web'): ClientHost {
  return {
    runtime,
    os: runtime === 'web' ? 'browser' : 'macos',
    navigation: {
      currentPath: () => '/',
      push: () => {},
      subscribe: () => () => {},
    },
    files: { save: async () => 'saved' },
    renderer: { kind: 'wasm' },
    configureViewport: () => () => {},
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
    expect(() => installClientHost(fakeHost('tauri'))).toThrow(
      'Client host has already been installed',
    );
  });

  it('cleanup removes only the host installed by that call', () => {
    const firstCleanup = installClientHost(fakeHost());
    firstCleanup();
    cleanup = installClientHost(fakeHost('tauri'));

    firstCleanup();

    expect(getClientHost().runtime).toBe('tauri');
  });
});
