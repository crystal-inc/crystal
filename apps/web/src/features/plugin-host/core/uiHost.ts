/**
 * `createUiHost` — the apps/web implementation of the neutral `@glaze/universal-plugin`
 * `PluginUI` contract (R4). It is the `ui` capability injected into the R3
 * `SessionBackend`: R3 currently seats a never-silent `Unimplemented` stub there
 * (`unimplementedRuntimePorts('glaze').ui` in `pluginBackend.ts`); R4c swaps that
 * stub for `createUiHost(getPluginBridge())`. This module does NOT rewire
 * `pluginBackend.ts` — it only provides the impl for R4c to wire.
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

import type { PluginUI, PluginUIShowOptions } from '@glaze/universal-plugin/session';
import type { PluginBridge } from './bridge';
import { usePluginHostStore } from './pluginHostStore';

/** Figma's default UI size when `showUI` omits dimensions; a sane fallback for penpot too. */
const DEFAULT_UI_WIDTH = 300;
const DEFAULT_UI_HEIGHT = 200;

/**
 * Build the `PluginUI` for a session over the given bridge. `show` writes the
 * session-local store; messaging + resize + close flow through the store and the
 * bridge. One plugin UI at a time (v1).
 *
 * The `signal` is the SESSION's abort signal (the panel aborts it on
 * close/replace/unmount). Every `onMessage` subscription this host opens is
 * unsubscribed when that signal fires OR when `close()` runs, so the shared
 * app-wide bridge never accumulates a torn-down session's handler (a leak +
 * duplicate-delivery across plugin runs). `session.close()` does NOT invoke
 * `PluginUI.close()`, so the signal is the reliable teardown hook.
 */
export function createUiHost(bridge: PluginBridge, signal?: AbortSignal): PluginUI {
  const unsubscribes = new Set<() => void>();
  const clearSubscriptions = (): void => {
    for (const off of unsubscribes) off();
    unsubscribes.clear();
  };
  signal?.addEventListener('abort', clearSubscriptions, { once: true });

  return {
    show(source: string, opts: PluginUIShowOptions): void {
      usePluginHostStore.getState().setUi({
        kind: opts.kind,
        source,
        width: opts.width ?? DEFAULT_UI_WIDTH,
        height: opts.height ?? DEFAULT_UI_HEIGHT,
        visible: opts.visible ?? true,
        title: opts.title,
      });
    },
    postMessage(payload: unknown): void {
      bridge.postToUI(payload);
    },
    onMessage(cb: (payload: unknown) => void): void {
      unsubscribes.add(bridge.onMessage(cb));
    },
    resize(width: number, height: number): void {
      usePluginHostStore.getState().setSize(width, height);
    },
    close(): void {
      usePluginHostStore.getState().clearUi();
      // Forget the iframe so a late UI→main message after close can't reach a
      // torn-down plugin (source identity no longer matches anything registered).
      bridge.registerIframe(null);
      // Drop this session's bridge handlers so the singleton bridge doesn't
      // fan future messages to a torn-down session (leak + duplicate delivery).
      clearSubscriptions();
    },
  };
}
