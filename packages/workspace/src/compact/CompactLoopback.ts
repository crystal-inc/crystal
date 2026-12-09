/**
 * An in-memory stand-in for the compact document server: it orders the
 * batches its clients send, answers each one (acknowledge or reject) and
 * broadcasts accepted batches to the other clients — the `CompactOutbox` /
 * `acknowledge` / `reject` / `applyRemote` seam of `CompactDocument`, with no
 * network in between. Used by tests (several clients on one server) and by
 * the local development mode, where no server speaks the batch protocol yet.
 *
 * - VALIDATING (a state is given): every batch goes through `applyOps` at the
 *   server's head, exactly as the server applies it; a refused batch is
 *   rejected to its sender.
 * - TRUSTING (no state): every batch is accepted in arrival order. Nothing is
 *   held but the sequence counter, so a large document costs no second copy.
 *
 * Answers are delivered on a microtask, never inside the sender's own
 * transaction or publication, as a network answer would be.
 */
import {
  applyOps,
  type ClientBatch,
  type CompactDocumentState,
  type DocumentOpsPolicy,
  type Rejection,
} from '@repo/document-ops';
import type { CompactDocument, CompactOutbox } from '@repo/engine/compact';

/**
 * One document's connection to whatever sequences its batches: its outbox,
 * bound to the document once the document exists (the document is built with
 * the outbox, so the link comes first). The answering side calls the
 * document's `acknowledge` / `reject` / `applyRemote`, outside its
 * transactions, and `resendPending` after a reconnect.
 */
export interface CompactTransportLink extends CompactOutbox {
  /** Bind the document the link answers (it must have been built with this outbox). */
  attach(doc: CompactDocument): void;
  /** Leave: nothing more is sent or answered. */
  close(): void;
}

/** A sequencer a compact-backed `WorkspaceDoc` connects to (the loopback below,
 * or an adapter over the v4 realtime client). */
export interface CompactTransport {
  link(): CompactTransportLink;
}

export interface CompactLoopbackServerOptions {
  /** The authoritative state to validate against (omitted: trusting mode). */
  readonly state?: CompactDocumentState | null;
  /** The sequence the server is at (defaults to the state's head, else 0). */
  readonly headSeq?: number;
  readonly policy?: DocumentOpsPolicy;
  /** Answer on a microtask (default). `false`: only when {@link CompactLoopbackServer.flush} is called — an unreachable server. */
  readonly autoFlush?: boolean;
}

interface Client {
  readonly name: string;
  doc: CompactDocument | null;
  open: boolean;
}

let nextClient = 0;

export class CompactLoopbackServer implements CompactTransport {
  readonly state: CompactDocumentState | null;
  private seq: number;
  private readonly policy: DocumentOpsPolicy | undefined;
  private readonly clients = new Set<Client>();
  private readonly queue: {
    readonly client: Client;
    readonly batch: ClientBatch;
  }[] = [];
  private scheduled = false;
  private readonly autoFlush: boolean;
  /** Every rejection answered, newest last (diagnostics). */
  readonly rejections: Rejection[] = [];

  constructor(options: CompactLoopbackServerOptions = {}) {
    this.state = options.state ?? null;
    this.seq = options.headSeq ?? this.state?.headSeq ?? 0;
    this.policy = options.policy;
    this.autoFlush = options.autoFlush ?? true;
  }

  get headSeq(): number {
    return this.seq;
  }

  link(): CompactTransportLink {
    const client: Client = {
      name: `loopback-${(nextClient += 1)}`,
      doc: null,
      open: true,
    };
    this.clients.add(client);
    return {
      send: (batch) => {
        if (!client.open) return;
        this.queue.push({ client, batch });
        this.schedule();
      },
      attach: (doc) => {
        client.doc = doc;
      },
      close: () => {
        client.open = false;
        this.clients.delete(client);
      },
    };
  }

  /** Answer everything queued now (tests; the microtask does it otherwise). */
  flush(): void {
    this.scheduled = false;
    while (this.queue.length > 0) {
      const { client, batch } = this.queue.shift()!;
      if (!client.open) continue;
      const seq = this.seq + 1;
      if (this.state) {
        const result = applyOps(this.state, batch, seq, this.policy);
        if (result.status === 'rejected') {
          this.rejections.push(result.rejection);
          client.doc?.reject(batch.opId, result.rejection);
          continue;
        }
      }
      this.seq = seq;
      for (const other of this.clients) {
        if (!other.doc) continue;
        if (other === client) other.doc.acknowledge(batch.opId, seq);
        else
          other.doc.applyRemote({
            seq,
            opId: batch.opId,
            actorId: client.name,
            ops: batch.ops,
          });
      }
    }
  }

  private schedule(): void {
    if (this.scheduled || !this.autoFlush) return;
    this.scheduled = true;
    queueMicrotask(() => this.flush());
  }
}
