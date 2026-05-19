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

/**
 * Uniform contract for an atomic-scoped buffer. NetworkUpdateBuffer and
 * PersistenceBuffer both satisfy this shape. AtomicContext calls them
 * directly; we don't expose it as a TS interface because the two consumers
 * are stable and adding new ones means editing AtomicContext anyway.
 *
 * Documented here for readers tracing the lifecycle:
 *   open()    — start intercepting; reset internal buffer
 *   commit()  — flush buffered work to its real destination, then detach
 *   discard() — drop buffered work without flushing, then detach
 */
export interface BufferLifecycle {
  open(): void;
  commit(): void;
  discard(): void;
}
