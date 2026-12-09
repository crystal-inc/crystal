import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createUiHost } from '@/features/plugin-host/core/uiHost';
import { usePluginHostStore } from '@/features/plugin-host/core/pluginHostStore';
import type { PluginBridge } from '@/features/plugin-host/core/bridge';

/**
 * `createUiHost` implements the neutral `@crystal/universal-plugin` `PluginUI`. It writes the
 * session-local store (asserted directly here, mirroring how the variable tests
 * assert `doc.tokenStore`) and forwards messaging/resize to the bridge. All
 * payloads are RAW — the host never inspects or rewraps them.
 */

function makeFakeBridge() {
  const registered: Array<Window | null> = [];
  const posted: unknown[] = [];
  const messageCallbacks: Array<(payload: unknown) => void> = [];
  const bridge: PluginBridge = {
    registerIframe: (win) => registered.push(win),
    postToUI: (payload) => posted.push(payload),
    onMessage: (cb) => {
      messageCallbacks.push(cb);
      return () => {
        const i = messageCallbacks.indexOf(cb);
        if (i >= 0) messageCallbacks.splice(i, 1);
      };
    },
    dispose: vi.fn(),
  };
  return { bridge, registered, posted, messageCallbacks };
}

describe('createUiHost', () => {
  beforeEach(() => {
    // Session-local module singleton — reset between tests.
    usePluginHostStore.getState().reset();
  });

  describe('show', () => {
    it('writes the store with an html source + explicit opts', () => {
      const { bridge } = makeFakeBridge();
      const ui = createUiHost(bridge);

      ui.show('<h1>hi</h1>', {
        kind: 'html',
        width: 420,
        height: 640,
        visible: true,
        title: 'My Plugin',
      });

      expect(usePluginHostStore.getState().ui).toMatchObject({
        kind: 'html',
        source: '<h1>hi</h1>',
        width: 420,
        height: 640,
        visible: true,
        title: 'My Plugin',
      });
      expect(typeof usePluginHostStore.getState().ui?.owner).toBe('symbol');
      expect(usePluginHostStore.getState().ui?.sessionNonce).toMatch(
        /^[a-f0-9]{48}$/,
      );
    });

    it('binds one nonce to the UI session and never reuses it for another session', () => {
      const { bridge } = makeFakeBridge();
      const first = createUiHost(bridge);
      first.show('<p>first</p>', { kind: 'html' });
      const firstNonce = usePluginHostStore.getState().ui?.sessionNonce;
      first.resize(400, 300);
      expect(usePluginHostStore.getState().ui?.sessionNonce).toBe(firstNonce);

      first.close();
      createUiHost(bridge).show('<p>second</p>', { kind: 'html' });
      expect(usePluginHostStore.getState().ui?.sessionNonce).not.toBe(
        firstNonce,
      );
    });

    it('rejects a live URL instead of creating a remote executable UI path', () => {
      const { bridge } = makeFakeBridge();
      const ui = createUiHost(bridge);

      expect(() =>
        ui.show('https://plugin.example/ui', {
          kind: 'url',
          width: 300,
          height: 200,
        }),
      ).toThrow(expect.objectContaining({ kind: 'RemoteUiSourceDenied' }));

      expect(usePluginHostStore.getState().ui).toBeNull();
    });

    it('applies default size + visible when opts omit them', () => {
      const { bridge } = makeFakeBridge();
      const ui = createUiHost(bridge);

      ui.show('<p>x</p>', { kind: 'html' });

      const state = usePluginHostStore.getState().ui;
      expect(state?.width).toBe(300);
      expect(state?.height).toBe(200);
      expect(state?.visible).toBe(true);
      expect(state?.title).toBeUndefined();
    });
  });

  describe('postMessage', () => {
    it('forwards the RAW payload to the bridge (no rewrap)', () => {
      const { bridge, posted } = makeFakeBridge();
      const ui = createUiHost(bridge);
      ui.show('<p>x</p>', { kind: 'html' });

      const payload = { pluginMessage: { type: 'go' } };
      ui.postMessage(payload);

      expect(posted).toEqual([payload]);
      expect(posted[0]).toBe(payload);
    });
  });

  describe('onMessage', () => {
    it('registers the callback with the bridge', () => {
      const { bridge, messageCallbacks } = makeFakeBridge();
      const ui = createUiHost(bridge);
      const cb = vi.fn();
      ui.show('<p>x</p>', { kind: 'html' });

      ui.onMessage(cb);

      expect(messageCallbacks).toHaveLength(1);
      messageCallbacks[0]!({ type: 'from-ui' });
      expect(cb).toHaveBeenCalledWith({ type: 'from-ui' });
    });
  });

  describe('resize', () => {
    it('updates the shown UI size', () => {
      const { bridge } = makeFakeBridge();
      const ui = createUiHost(bridge);
      ui.show('<p>x</p>', { kind: 'html', width: 300, height: 200 });

      ui.resize(500, 700);

      const state = usePluginHostStore.getState().ui;
      expect(state?.width).toBe(500);
      expect(state?.height).toBe(700);
    });

    it('is a no-op when no UI is shown', () => {
      const { bridge } = makeFakeBridge();
      const ui = createUiHost(bridge);

      expect(() => ui.resize(500, 700)).not.toThrow();
      expect(usePluginHostStore.getState().ui).toBeNull();
    });
  });

  describe('close', () => {
    it('clears the store UI and unregisters the iframe from the bridge', () => {
      const { bridge, registered } = makeFakeBridge();
      const ui = createUiHost(bridge);
      ui.show('<p>x</p>', { kind: 'html' });

      ui.close();

      expect(usePluginHostStore.getState().ui).toBeNull();
      expect(registered).toEqual([null]);
    });

    it('drops every bridge subscription so the singleton bridge does not leak it', () => {
      const { bridge, messageCallbacks } = makeFakeBridge();
      const ui = createUiHost(bridge);
      ui.onMessage(vi.fn());
      ui.onMessage(vi.fn());
      expect(messageCallbacks).toHaveLength(2);

      ui.close();

      expect(messageCallbacks).toHaveLength(0);
    });
  });

  describe('teardown via the session abort signal', () => {
    it('drops bridge subscriptions when the signal aborts (session close does not call ui.close)', () => {
      const { bridge, messageCallbacks } = makeFakeBridge();
      const ac = new AbortController();
      const ui = createUiHost(bridge, ac.signal);
      ui.onMessage(vi.fn());
      expect(messageCallbacks).toHaveLength(1);

      ac.abort();

      expect(messageCallbacks).toHaveLength(0);
    });

    it('a subscription opened AFTER an abort is not retained across a second abort cycle', () => {
      const { bridge, messageCallbacks } = makeFakeBridge();
      const ac = new AbortController();
      const ui = createUiHost(bridge, ac.signal);
      ac.abort();

      // The host is torn down, so a late subscription is ignored.
      ui.onMessage(vi.fn());
      ui.close();

      expect(messageCallbacks).toHaveLength(0);
    });
  });
});
