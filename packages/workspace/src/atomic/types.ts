/**
 * Shared types for the atomic folder. Pure types — no runtime.
 */

/**
 * Broadcasts a merged Y.Doc update payload to remote peers. Today this is
 * empty (no multiplayer); future `y-websocket` / `y-webrtc` integration
 * registers a real implementation via `attachAtomic`.
 */
export interface OutboundUpdateBroadcaster {
  send(update: Uint8Array, origin: unknown): void;
}
