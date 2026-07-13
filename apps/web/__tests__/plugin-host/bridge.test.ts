import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createPluginBridge,
  MAX_PLUGIN_MESSAGE_BYTES,
  type PluginBridge,
} from '@/features/plugin-host/core/bridge';

/**
 * Node-env bridge tests — no real DOM. We inject a fake host window that records
 * the single `message` listener the bridge installs, plus fake iframe windows
 * (each a distinct object reference, so `event.source === registeredWin` identity
 * filtering is exercised for real).
 */

type MessageHandler = (event: MessageEvent) => void;

/** A fake host window: captures the bridge's listener and lets a test dispatch to it. */
function makeHostWindow() {
  let handler: MessageHandler | null = null;
  return {
    addEventListener(type: 'message', cb: MessageHandler): void {
      if (type === 'message') handler = cb;
    },
    removeEventListener(type: 'message', cb: MessageHandler): void {
      if (type === 'message' && handler === cb) handler = null;
    },
    /** Simulate an inbound MessageEvent from `source` carrying `data`. */
    dispatch(data: unknown, source: unknown): void {
      handler?.({ data, source } as MessageEvent);
    },
    get hasListener(): boolean {
      return handler !== null;
    },
  };
}

/** A fake iframe contentWindow: records what main→UI posted to it. */
function makeIframeWindow() {
  const posted: Array<{ payload: unknown; targetOrigin: string }> = [];
  const win = {
    postMessage(payload: unknown, targetOrigin: string): void {
      posted.push({ payload, targetOrigin });
    },
  };
  return { win: win as unknown as Window, posted };
}

describe('createPluginBridge', () => {
  let hostWindow: ReturnType<typeof makeHostWindow>;
  let bridge: PluginBridge;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    hostWindow = makeHostWindow();
    bridge = createPluginBridge({ hostWindow });
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    bridge.dispose();
    warnSpy.mockRestore();
  });

  it('installs exactly one message listener on the host window', () => {
    expect(hostWindow.hasListener).toBe(true);
  });

  describe('main→UI (postToUI)', () => {
    it('posts the RAW payload to the registered iframe window with targetOrigin "*"', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);

      const payload = { pluginMessage: { type: 'hello', n: 1 } };
      bridge.postToUI(payload);

      expect(iframe.posted).toHaveLength(1);
      expect(iframe.posted[0].payload).toBe(payload); // verbatim, no rewrap
      expect(iframe.posted[0].targetOrigin).toBe('*');
    });

    it('is a no-op when no iframe is registered', () => {
      expect(() => bridge.postToUI({ any: 'thing' })).not.toThrow();
    });
  });

  describe('UI→main (onMessage) — source-identity filter', () => {
    it('delivers a message whose source === the registered iframe, RAW', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      bridge.onMessage(cb);

      const payload = { fromUI: true, value: 42 };
      hostWindow.dispatch(payload, iframe.win);

      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith(payload); // unwrapped, façade owns the envelope
    });

    it('DROPS a message from a different source (not our iframe) — silent, no warn', () => {
      const iframe = makeIframeWindow();
      const foreign = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      bridge.onMessage(cb);

      hostWindow.dispatch({ evil: true }, foreign.win);

      expect(cb).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled(); // foreign source is expected noise, not an anomaly
    });

    it('DROPS a message when no iframe is registered', () => {
      const cb = vi.fn();
      bridge.onMessage(cb);
      hostWindow.dispatch({ x: 1 }, makeIframeWindow().win);
      expect(cb).not.toHaveBeenCalled();
    });

    it('DROPS an oversized same-source message with a dev warn (never-silent)', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      bridge.onMessage(cb);

      const huge = 'x'.repeat(MAX_PLUGIN_MESSAGE_BYTES + 1);
      hostWindow.dispatch(huge, iframe.win);

      expect(cb).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0][0])).toMatch(/oversized/i);
    });

    it('DROPS a malformed same-source message (undefined data) with a dev warn', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      bridge.onMessage(cb);

      hostWindow.dispatch(undefined, iframe.win);

      expect(cb).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0][0])).toMatch(/malformed/i);
    });

    it('delivers a just-at-cap payload (boundary is inclusive)', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      bridge.onMessage(cb);

      const atCap = 'y'.repeat(MAX_PLUGIN_MESSAGE_BYTES);
      hostWindow.dispatch(atCap, iframe.win);

      expect(cb).toHaveBeenCalledTimes(1);
    });

    it('fans a message out to every registered callback; one throwing does not break the rest', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const good1 = vi.fn();
      const boom = vi.fn(() => {
        throw new Error('handler blew up');
      });
      const good2 = vi.fn();
      bridge.onMessage(good1);
      bridge.onMessage(boom);
      bridge.onMessage(good2);

      hostWindow.dispatch({ ok: true }, iframe.win);

      expect(good1).toHaveBeenCalledTimes(1);
      expect(good2).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalled(); // the throw is surfaced, never swallowed silently
    });

    it('stops delivering after the iframe is unregistered (registerIframe(null))', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      bridge.onMessage(cb);

      bridge.registerIframe(null);
      hostWindow.dispatch({ x: 1 }, iframe.win);

      expect(cb).not.toHaveBeenCalled();
    });

    it('onMessage returns an unsubscribe that stops a later message reaching the old handler', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      const off = bridge.onMessage(cb);

      // Delivered while subscribed.
      hostWindow.dispatch({ n: 1 }, iframe.win);
      expect(cb).toHaveBeenCalledTimes(1);

      // After unsubscribe, a subsequent message must NOT reach the handler.
      off();
      hostWindow.dispatch({ n: 2 }, iframe.win);
      expect(cb).toHaveBeenCalledTimes(1);
    });

    it('unsubscribing one handler leaves the others receiving messages', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const stays = vi.fn();
      const goes = vi.fn();
      bridge.onMessage(stays);
      const off = bridge.onMessage(goes);

      off();
      hostWindow.dispatch({ ok: true }, iframe.win);

      expect(goes).not.toHaveBeenCalled();
      expect(stays).toHaveBeenCalledTimes(1);
    });
  });

  describe('dispose', () => {
    it('removes the window listener so a post-dispose message never fires a callback', () => {
      const iframe = makeIframeWindow();
      bridge.registerIframe(iframe.win);
      const cb = vi.fn();
      bridge.onMessage(cb);

      bridge.dispose();
      expect(hostWindow.hasListener).toBe(false);

      hostWindow.dispatch({ x: 1 }, iframe.win);
      expect(cb).not.toHaveBeenCalled();
    });

    it('is idempotent', () => {
      expect(() => {
        bridge.dispose();
        bridge.dispose();
      }).not.toThrow();
    });
  });
});
