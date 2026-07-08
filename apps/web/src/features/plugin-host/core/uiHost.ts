/**
 * `createUiHost` — the apps/web implementation of the neutral `@uplug/sdk`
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

import type { PluginUI, PluginUIShowOptions } from '@uplug/sdk/session';
import type { PluginBridge } from './bridge';
import { usePluginHostStore } from './pluginHostStore';

/** Figma's default UI size when `showUI` omits dimensions; a sane fallback for penpot too. */
const DEFAULT_UI_WIDTH = 300;
const DEFAULT_UI_HEIGHT = 200;

/**
 * Build the `PluginUI` for a session over the given bridge. `show` writes the
 * session-local store; messaging + resize + close flow through the store and the
 * bridge. One plugin UI at a time (v1).
 */
export function createUiHost(bridge: PluginBridge): PluginUI {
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
      bridge.onMessage(cb);
    },
    resize(width: number, height: number): void {
      usePluginHostStore.getState().setSize(width, height);
    },
    close(): void {
      usePluginHostStore.getState().clearUi();
      // Forget the iframe so a late UI→main message after close can't reach a
      // torn-down plugin (source identity no longer matches anything registered).
      bridge.registerIframe(null);
    },
  };
}
