/**
 * Support for the compact (v4) realtime tests: an in-memory v4 server running the real
 * `applyOps`, and a fake socket wired to it.
 */
import { vi } from 'vitest';
import {
  encodeCompactSnapshotEnvelope,
  type RealtimeAuthor,
} from '@repo/api-contracts';
import {
  CompactDocumentState,
  applyOps,
  encodeBase64,
  encodeBatch,
  encodeSnapshot,
  type ClientBatch,
} from '@repo/document-ops';
import { sha256 } from '@repo/shared';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as Y from 'yjs';
import { decodeSnapshot } from '@repo/document-ops';
import type { WorkspaceRealtimeSocket } from '@/features/editor/core/workspace/workspaceRealtimeClient';

export const DOC = 'document-1';
export const ENDPOINT = 'wss://api.example.com/realtime/workspace';
export const GENESIS = `sha256:${'0'.repeat(64)}`;
export const hashOf = (bytes: Uint8Array) => `sha256:${sha256(bytes)}`;
const chain = (previous: string, updateHash: string) =>
  `sha256:${sha256(`${previous}\0${updateHash}`)}`;

export type Row = {
  seq: number;
  batch: ClientBatch;
  bytes: Uint8Array;
  stateHash: string;
  author?: RealtimeAuthor;
};

/**
 * An in-memory v4 server: the real `applyOps` at its head, the op log, idempotency by opId, a
 * snapshot route and the `/updates` replay route.
 */
export class FakeServer {
  readonly state: CompactDocumentState;
  /** The resource roots served with the snapshot (one Yjs update). */
  resources: Uint8Array;
  /** Collaboration frames received, in order. */
  readonly collaborationFrames: Record<string, unknown>[] = [];
  /** Batch frames received (with their optional gesture), in order. */
  readonly batchFrames: Record<string, unknown>[] = [];
  /** Answer every hello with a snapshot (a cursor the server cannot verify). */
  refuseCursors = false;
  /** Answer the next N batches `rate-limited` instead of applying them. */
  rateLimitNext = 0;

  constructor(
    options: { state?: CompactDocumentState; resources?: Uint8Array } = {},
  ) {
    this.state = options.state ?? new CompactDocumentState();
    this.resources = options.resources ?? new Uint8Array();
    this.baseSeq = this.state.headSeq;
  }
  generation = 1;
  rows: Row[] = [];
  sockets = new Set<FakeSocket>();
  /** When false, head advances carry no batch (the client must replay over HTTP). */
  inlineHeads = true;
  /** When false, nothing is broadcast (a lost hint). */
  broadcastHeads = true;

  /** The sequence the state started at (a server state built from a snapshot). */
  baseSeq = 0;

  get seq() {
    return this.baseSeq + this.rows.length;
  }
  get stateHash() {
    return this.rows.at(-1)?.stateHash ?? GENESIS;
  }

  /** A write made by another party straight into the log. */
  commit(batch: ClientBatch, author?: RealtimeAuthor): Row {
    const existing = this.rows.find((row) => row.batch.opId === batch.opId);
    if (existing) return existing;
    const result = applyOps(this.state, batch, this.seq + 1);
    if (result.status !== 'accepted')
      throw new Error(`fixture batch refused: ${result.rejection.code}`);
    const bytes = encodeBatch(batch);
    const row = {
      seq: this.seq + 1,
      batch,
      bytes,
      stateHash: chain(this.stateHash, hashOf(bytes)),
      author,
    };
    this.rows.push(row);
    if (this.broadcastHeads)
      for (const socket of this.sockets) socket.deliver(this.headFrame(row));
    return row;
  }

  headFrame(row: Row) {
    return {
      kind: 'headAdvanced',
      documentId: DOC,
      generation: this.generation,
      seq: row.seq,
      stateHash: row.stateHash,
      author: row.author ?? { kind: 'user' },
      ...(this.inlineHeads
        ? {
            batch: {
              seq: row.seq,
              opId: row.batch.opId,
              actorId: 'user',
              ops: row.batch.ops,
            },
          }
        : {}),
    };
  }

  receive(socket: FakeSocket, frame: Record<string, unknown>) {
    if (frame.kind === 'hello')
      return this.hello(
        socket,
        frame.cursor as { generation: number; serverSeq: number } | null,
      );
    if (frame.kind === 'collaboration') {
      this.collaborationFrames.push(frame);
      return;
    }
    if (frame.kind === 'batch') {
      this.batchFrames.push(frame);
      const batch = frame.batch as ClientBatch;
      if (this.rateLimitNext > 0) {
        this.rateLimitNext -= 1;
        return socket.deliver({
          kind: 'batchRejected',
          documentId: DOC,
          generation: this.generation,
          opId: batch.opId,
          reason: 'rate-limited',
        });
      }
      if (frame.generation !== this.generation) {
        return socket.deliver({
          kind: 'batchRejected',
          documentId: DOC,
          generation: this.generation,
          opId: batch.opId,
          reason: 'stale-permission',
        });
      }
      const existing = this.rows.find((row) => row.batch.opId === batch.opId);
      if (existing) {
        return socket.deliver({
          kind: 'batchAccepted',
          documentId: DOC,
          generation: this.generation,
          opId: batch.opId,
          seq: existing.seq,
          stateHash: existing.stateHash,
        });
      }
      const result = applyOps(this.state, batch, this.seq + 1);
      if (result.status === 'rejected') {
        return socket.deliver({
          kind: 'batchRejected',
          documentId: DOC,
          generation: this.generation,
          opId: batch.opId,
          reason: 'invalid',
          rejection: result.rejection,
        });
      }
      const bytes = encodeBatch(batch);
      const row = {
        seq: this.seq + 1,
        batch,
        bytes,
        stateHash: chain(this.stateHash, hashOf(bytes)),
      };
      this.rows.push(row);
      socket.deliver({
        kind: 'batchAccepted',
        documentId: DOC,
        generation: this.generation,
        opId: batch.opId,
        seq: row.seq,
        stateHash: row.stateHash,
      });
      if (this.broadcastHeads)
        for (const peer of this.sockets) peer.deliver(this.headFrame(row));
    }
  }

  hello(
    socket: FakeSocket,
    cursor: { generation: number; serverSeq: number } | null,
  ) {
    const head = {
      documentId: DOC,
      access: 'editor',
      generation: this.generation,
      serverSeq: this.seq,
      stateHash: this.stateHash,
    };
    if (
      !this.refuseCursors &&
      cursor &&
      cursor.generation === this.generation &&
      cursor.serverSeq >= this.baseSeq &&
      cursor.serverSeq <= this.seq
    ) {
      if (cursor.serverSeq === this.seq)
        return socket.deliver({ kind: 'accepted', ...head });
      const batches = this.rows
        .slice(cursor.serverSeq - this.baseSeq)
        .map((row) => ({
          batch: {
            seq: row.seq,
            opId: row.batch.opId,
            actorId: 'user',
            ops: row.batch.ops,
          },
          stateHash: row.stateHash,
          author: row.author ?? { kind: 'user' },
        }));
      return socket.deliver({
        kind: 'missingBatches',
        ...head,
        batches,
        complete: true,
      });
    }
    const bytes = this.snapshotBytes();
    socket.deliver({
      kind: 'snapshotPointer',
      ...head,
      digest: hashOf(bytes),
      byteLength: bytes.byteLength,
      url: `/rpc/documents/${DOC}/snapshot?generation=${this.generation}&serverSeq=${this.seq}`,
    });
  }

  snapshotBytes() {
    return encodeCompactSnapshotEnvelope(
      encodeSnapshot(this.state),
      this.resources,
    );
  }

  /** The HTTP side: the snapshot and the `/updates` replay pages. */
  readonly fetch = vi.fn(
    async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/snapshot')) {
        return new Response(this.snapshotBytes() as Uint8Array<ArrayBuffer>, {
          status: 200,
        });
      }
      if (url.pathname.endsWith('/updates')) {
        const afterSeq = Number(url.searchParams.get('afterSeq'));
        const items = this.rows
          .slice(afterSeq - this.baseSeq, afterSeq - this.baseSeq + 64)
          .map((row) => ({
            serverSeq: row.seq,
            generation: this.generation,
            updateId: row.batch.opId,
            updateHash: hashOf(row.bytes),
            stateHash: row.stateHash,
            byteLength: row.bytes.byteLength,
            update: encodeBase64(row.bytes),
            author: row.author ?? { kind: 'user' },
          }));
        return Response.json({
          documentId: DOC,
          generation: this.generation,
          headSeq: this.seq,
          headStateHash: this.stateHash,
          items,
          nextSeq: items.at(-1)?.serverSeq ?? afterSeq,
          hasMore: afterSeq + items.length < this.seq,
        });
      }
      return new Response(null, { status: 404 });
    },
  );
}

export class FakeSocket implements WorkspaceRealtimeSocket {
  readyState = 0;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  readonly server: FakeServer;
  constructor(server: FakeServer) {
    this.server = server;
    server.sockets.add(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.emit('open', {});
    });
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: unknown) {
    for (const listener of [...(this.listeners.get(type) ?? [])])
      listener(event);
  }
  send(data: string) {
    const frame = JSON.parse(data) as Record<string, unknown>;
    queueMicrotask(() => this.server.receive(this, frame));
  }
  deliver(frame: unknown) {
    if (this.readyState !== 1) return;
    queueMicrotask(() => this.emit('message', { data: JSON.stringify(frame) }));
  }
  close(code = 1000, reason = '') {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.server.sockets.delete(this);
    queueMicrotask(() => this.emit('close', { code, reason }));
  }
}

/** A server holding a real compact workspace (meta, a page with a node) and resource roots with a font. */
export async function serverWithWorkspace() {
  const source = await WorkspaceTesting.openCompact({ workspaceId: DOC });
  const pageId = source.getPages()[0]!.id;
  await source.atomic('Add', () =>
    source.getPage(pageId)!.sceneGraph.addNode({
      ...createTestNode('rect', {
        transform: { x: 5, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'server-node',
      name: 'server-node',
    }),
  );
  source.addFont({
    id: 'font-1',
    family: 'Inter',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([1, 2, 3]),
  });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const compact = source.compactDocument!;
  compact.loadAllPages();
  const state = decodeSnapshot(encodeSnapshot(compact.committed));
  const resources = Y.encodeStateAsUpdate(source.ydoc);
  await source.destroy();
  return { server: new FakeServer({ state, resources }), pageId };
}
