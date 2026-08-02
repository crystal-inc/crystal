import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginBridge } from '@/features/plugin-host/core/bridge';
import { createUiHost } from '@/features/plugin-host/core/uiHost';
import { usePluginHostStore } from '@/features/plugin-host/core/pluginHostStore';

describe('createUiHost ownership', () => {
  beforeEach(() => {
    usePluginHostStore.getState().reset();
  });

  it('clears owned UI and unregisters the iframe when the session signal aborts', () => {
    const registerIframe = vi.fn();
    const bridge: PluginBridge = {
      registerIframe,
      postToUI: vi.fn(),
      onMessage: () => vi.fn(),
      dispose: vi.fn(),
    };
    const ac = new AbortController();
    const host = createUiHost(bridge, ac.signal);
    host.show('<p>A</p>', { kind: 'html' });

    ac.abort();

    expect(usePluginHostStore.getState().ui).toBeNull();
    expect(registerIframe).toHaveBeenCalledWith(null);
  });

  it('a stale host cannot resize, clear, or unregister a replacement UI', () => {
    const registerIframe = vi.fn();
    const bridge: PluginBridge = {
      registerIframe,
      postToUI: vi.fn(),
      onMessage: () => vi.fn(),
      dispose: vi.fn(),
    };
    const oldHost = createUiHost(bridge);
    const replacement = createUiHost(bridge);
    oldHost.show('old', { kind: 'html', width: 100, height: 100 });
    replacement.show('new', { kind: 'html', width: 300, height: 200 });

    oldHost.resize(10, 10);
    oldHost.close();

    expect(usePluginHostStore.getState().ui).toMatchObject({
      source: 'new',
      width: 300,
      height: 200,
    });
    expect(registerIframe).not.toHaveBeenCalledWith(null);
  });
});
