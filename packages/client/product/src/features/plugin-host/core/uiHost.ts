/**
 * `createUiHost` — the product implementation of the neutral `@crystal/universal-plugin`
 * `PluginUI` contract (R4). It is the `ui` capability injected into the R3
 * `SessionBackend`: `pluginBackend.ts` injects this implementation for the
 * active plugin session, while headless/no-document hosts retain the SDK's
 * typed unavailable ports.
 *
 * Split of concerns:
 *   - STATE (what UI is shown, its size/visibility) → `pluginHostStore` (R4c's
 *     `PluginIframe` renders off it).
 *   - TRANSPORT (main↔UI messages) → `bridge` (`postToUI` / `onMessage`).
 *
 * Payloads are RAW / UNWRAPPED. The SDK façades own their envelopes (figma wraps
 * `{ pluginMessage }`, penpot passes through) — this host moves the payload
 * verbatim in both directions and never inspects or rewraps it.
 */

import type {
  PluginUI,
  PluginUIShowOptions,
} from '@crystal/universal-plugin/session';
import { bytesToHex } from '@repo/shared';
import type { PluginBridge } from './bridge';
import { usePluginHostStore } from './pluginHostStore';

/** Figma's default UI size when `showUI` omits dimensions. */
const DEFAULT_UI_WIDTH = 300;
const DEFAULT_UI_HEIGHT = 200;

export class PluginUiSourceError extends Error {
  readonly kind = 'RemoteUiSourceDenied' as const;

  constructor() {
    super('Plugin UI must come from validated installed artifact bytes');
    this.name = 'PluginUiSourceError';
  }
}

/**
 * Build the `PluginUI` for a session over the given bridge. `show` writes the
 * session-local store; messaging + resize + close flow through the store and the
 * bridge. One plugin UI at a time (v1).
 *
 * The `signal` is the SESSION's abort signal (the panel aborts it on
 * close/replace/unmount). Every `onMessage` subscription this host opens is
 * unsubscribed when that signal fires OR when `close()` runs, so the shared
 * app-wide bridge never accumulates a torn-down session's handler (a leak +
 * duplicate-delivery across plugin runs). Ownership tokens ensure a late close
 * or resize from an older session cannot affect its replacement.
 */
export function createUiHost(
  bridge: PluginBridge,
  signal?: AbortSignal,
): PluginUI {
  const owner = Symbol('plugin-ui-session');
  const sessionNonce = createSessionNonce();
  let closed = signal?.aborted ?? false;
  const unsubscribes = new Set<() => void>();
  const clearSubscriptions = (): void => {
    for (const off of unsubscribes) off();
    unsubscribes.clear();
  };
  const clearOwnedUi = (): void => {
    closed = true;
    clearSubscriptions();
    const state = usePluginHostStore.getState();
    if (state.ui?.owner === owner) {
      state.clearUi(owner);
      bridge.registerIframe(null);
    }
  };
  if (!signal?.aborted)
    signal?.addEventListener('abort', clearOwnedUi, { once: true });

  return {
    show(source: string, opts: PluginUIShowOptions): void {
      if (closed) return;
      if (opts.kind !== 'html') throw new PluginUiSourceError();
      usePluginHostStore.getState().setUi({
        owner,
        sessionNonce,
        kind: opts.kind,
        source,
        width: opts.width ?? DEFAULT_UI_WIDTH,
        height: opts.height ?? DEFAULT_UI_HEIGHT,
        visible: opts.visible ?? true,
        title: opts.title,
      });
    },
    postMessage(payload: unknown): void {
      if (!closed && usePluginHostStore.getState().ui?.owner === owner)
        bridge.postToUI(payload);
    },
    onMessage(cb: (payload: unknown) => void): void {
      if (closed) return;
      unsubscribes.add(
        bridge.onMessage((payload) => {
          if (usePluginHostStore.getState().ui?.owner === owner) cb(payload);
        }),
      );
    },
    resize(width: number, height: number): void {
      if (!closed) usePluginHostStore.getState().setSize(width, height, owner);
    },
    close(): void {
      clearOwnedUi();
    },
  };
}

function createSessionNonce(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}
