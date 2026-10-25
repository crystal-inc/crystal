import * as Y from 'yjs';
import type { OutboundUpdateBroadcaster } from './types';

/**
 * Buffers outbound Y.Doc updates during an atomic context. On open, subscribes
 * to `ydoc.on('update', ...)` and accumulates updates whose origin matches
 * the registered "local origin" (typically the `WorkspaceDoc` instance or its
 * structured `LocalOrigin`). On commit, the accumulated updates are merged
 * via `Y.mergeUpdates` and shipped as a single packet to the registered
 * broadcaster. On discard, the buffer is dropped without broadcasting.
 *
 * Without a broadcaster there is nothing to capture or send. Keep the open /
 * commit / discard lifecycle, but install no update listener: its mere presence
 * makes Yjs encode bytes even when nobody consumes them. Other update receivers
 * (persistence or realtime) retain their own independent subscriptions.
 */
export class NetworkUpdateBuffer {
  private readonly ydoc: Y.Doc;
  private readonly broadcaster: OutboundUpdateBroadcaster | null;
  /** Reference object identifying "our" origin. Updates whose origin
   *  equals this (or whose `origin.host` equals this) are buffered. */
  private readonly localOrigin: unknown;
  private active = false;
  private buffer: Uint8Array[] = [];
  private listener: ((update: Uint8Array, origin: unknown) => void) | null =
    null;

  constructor(
    ydoc: Y.Doc,
    broadcaster: OutboundUpdateBroadcaster | null,
    localOrigin: unknown,
  ) {
    this.ydoc = ydoc;
    this.broadcaster = broadcaster;
    this.localOrigin = localOrigin;
  }

  open(): void {
    if (this.active) throw new Error('NetworkUpdateBuffer already open');
    this.buffer = [];
    if (this.broadcaster === null) {
      this.active = true;
      return;
    }
    const handler = (update: Uint8Array, origin: unknown) => {
      if (this.matches(origin)) {
        this.buffer.push(update);
      }
    };
    this.listener = handler;
    this.ydoc.on('update', handler);
    // Set `active` LAST so a throw from `ydoc.on(...)` can't leave a
    // partially-opened buffer that rejects the next open() with
    // "already open" while having no actual listener attached.
    this.active = true;
  }

  commit(): void {
    if (!this.active) return;
    try {
      if (this.broadcaster && this.buffer.length > 0) {
        const merged = Y.mergeUpdates(this.buffer);
        this.broadcaster.send(merged, this.localOrigin);
      }
    } finally {
      this.deactivate();
    }
  }

  discard(): void {
    if (!this.active) return;
    this.deactivate();
  }

  private deactivate(): void {
    if (this.listener) this.ydoc.off('update', this.listener);
    this.listener = null;
    this.buffer = [];
    this.active = false;
  }

  private matches(origin: unknown): boolean {
    if (origin === this.localOrigin) return true;
    if (origin && typeof origin === 'object' && 'host' in origin) {
      return (origin as { host?: unknown }).host === this.localOrigin;
    }
    return false;
  }
}
