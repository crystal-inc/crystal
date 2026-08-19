/**
 * The native `localBridge` client-host capability: Crystal's local document API
 * over the loopback listener in `src-tauri/plugins/tauri-plugin-glaze-local-bridge`.
 *
 * The Rust side owns the socket and the gate — it binds both loopback addresses
 * (`127.0.0.1` and `::1`) on one port and refuses every connection that does not
 * carry a live pairing code or session token — and
 * hands over opaque strings. This file only correlates events with connections;
 * it never looks inside a frame, because the protocol and its bounded parser
 * live in the product, where a malformed message can be refused as data.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { LocalBridgeConnectionV1, LocalBridgeHostV1 } from '@repo/product/platform';

interface OpenPayload {
  connectionId: string;
  sessionToken: string;
  resumed: boolean;
  origin: string | null;
}

interface FramePayload {
  connectionId: string;
  frame: string;
}

interface ClosePayload {
  connectionId: string;
}

/**
 * Tauri's `listen` resolves asynchronously, but a `ClientHost` subscription is
 * synchronous. Returning the unsubscribe immediately and detaching once the
 * listener lands keeps the contract without losing a subscription that was
 * cancelled while it was still being attached.
 */
function subscribe<TPayload>(
  event: string,
  handler: (payload: TPayload) => void,
): () => void {
  let unlisten: UnlistenFn | undefined;
  let cancelled = false;

  void listen<TPayload>(event, ({ payload }) => handler(payload)).then((detach) => {
    if (cancelled) {
      detach();
      return;
    }
    unlisten = detach;
  });

  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/**
 * A command defined by a Tauri PLUGIN is addressed `plugin:<name>|<command>`.
 *
 * Invoking the bare name reaches only the application's own handler, so Tauri
 * answers `Command local_bridge_start not found` — which reads like a missing
 * registration and is not one. The plugin registers under the name below, in
 * `plugins/tauri-plugin-glaze-local-bridge/src/lib.rs`, and its commands are
 * granted in `capabilities/default.json` under the same prefix.
 */
const BRIDGE_PLUGIN = 'glaze-local-bridge';
const command = (name: string): string => `plugin:${BRIDGE_PLUGIN}|${name}`;

export function createLocalBridgeHost(): LocalBridgeHostV1 {
  return {
    start: (port) => invoke<{ port: number }>(command('local_bridge_start'), { port }),
    stop: () => invoke<void>(command('local_bridge_stop')),
    issuePairingCode: () =>
      invoke<{ code: string; expiresInMs: number }>(command('local_bridge_issue_pairing_code')),
    send: (connectionId, frame) =>
      invoke<void>(command('local_bridge_send'), { connectionId, frame }),
    onOpen: (listener) =>
      subscribe<OpenPayload>('local-bridge://open', (payload) => {
        const connection: LocalBridgeConnectionV1 = {
          connectionId: payload.connectionId,
          sessionToken: payload.sessionToken,
          resumed: payload.resumed,
          origin: payload.origin,
        };
        listener(connection);
      }),
    onFrame: (listener) =>
      subscribe<FramePayload>('local-bridge://message', (payload) =>
        listener({ connectionId: payload.connectionId, frame: payload.frame }),
      ),
    onClose: (listener) =>
      subscribe<ClosePayload>('local-bridge://close', (payload) =>
        listener({ connectionId: payload.connectionId }),
      ),
  };
}
