import * as Y from 'yjs';
import { createNativeLocalAgentHost } from '../../../../../../../apps/native/src/host/localAgent';
import { readDocumentRecords } from '../../../../../../../apps/native/__tests__/host/_documentRecords';

type Channel = { onmessage: (value: unknown) => void };
type Frame = {
  kind: string;
  documentId: string;
  libraryId?: string;
  records?: readonly Uint8Array[];
  update?: string;
  stateVector?: string;
  preserveTurns?: true;
  unused?: true;
};
const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));
const text = (value: Uint8Array) => Buffer.from(value).toString('base64');

/**
 * The native process and the helper behind it, as the shell and the helper act:
 * any frame but a close or an unbind starts a stopped helper, a stopped helper
 * refuses a close, frames of one document run in order, and an accepted agent
 * write stays in the helper's journal and is replayed into every new replica.
 */
export function helperProcess({ startMs = 20 } = {}) {
  let running = false;
  let starting: Promise<void> | undefined;
  let principal: string | null = null;
  let stop!: (reason: unknown) => void;
  let stopped: Promise<never>;
  let stream: { channel: Channel; sequence: number } | undefined;
  const replicas = new Map<string, Y.Doc>();
  const journal = new Map<string, Uint8Array[]>();
  const queues = new Map<string, Promise<unknown>>();
  const frames: string[] = [];
  /** Holds or refuses a frame before the helper serves it. */
  let before: (frame: Frame) => Promise<void> | void = () => {};
  const keyOf = (frame: Pick<Frame, 'documentId' | 'libraryId'>) =>
    `${frame.libraryId}/${frame.documentId}`;
  const ensure = async () => {
    if (running) return;
    starting ??= new Promise((resolve) =>
      setTimeout(() => {
        running = true;
        starting = undefined;
        stopped = new Promise((_, reject) => {
          stop = reject;
        });
        stopped.catch(() => {});
        resolve();
      }, startMs),
    );
    await starting;
  };
  const publish = (
    frame: Frame,
    update: Uint8Array,
    parts = 1,
    [from, to] = [0, parts],
  ) => {
    if (!stream) return;
    const size = Math.ceil(update.length / parts);
    for (let index = from; index < to; index++)
      stream.channel.onmessage({
        version: 1,
        requestId: 'updates',
        sequence: stream.sequence++,
        payload: {
          kind: 'document-agent-update',
          documentId: frame.documentId,
          libraryId: frame.libraryId,
          update: text(update.slice(index * size, (index + 1) * size)),
          ...(parts > 1 ? { part: { id: 'parts', index, count: parts } } : {}),
        },
      });
  };
  const serve = async (frame: Frame) => {
    const key = keyOf(frame);
    await before(frame);
    const replica = replicas.get(key);
    if (frame.kind === 'document-close') {
      replicas.delete(key);
      return { kind: 'ok' };
    }
    if (frame.kind === 'document-open') {
      const next = new Y.Doc();
      for (const record of frame.records!) Y.applyUpdate(next, record);
      const had = Y.encodeStateVector(next);
      for (const update of journal.get(key) ?? []) Y.applyUpdate(next, update);
      replicas.set(key, next);
      const missing = Y.encodeStateAsUpdate(next, had);
      if (Y.encodeStateVector(next).join() !== had.join())
        publish(frame, missing);
      return { kind: 'ok' };
    }
    if (!replica) return { kind: 'error', code: 'NOT_OPEN' };
    if (frame.kind === 'document-update') {
      Y.applyUpdate(replica, bytes(frame.update!));
      return { kind: 'ok' };
    }
    const vector = bytes(frame.stateVector!);
    const missing = Y.encodeStateAsUpdate(replica, vector);
    if (missing.length > 2) publish(frame, missing);
    return {
      kind: 'document-sync-result',
      stateVector: text(Y.encodeStateVector(replica)),
    };
  };
  const invoke = async (
    command: string,
    args: Record<string, unknown> | Uint8Array = {},
  ): Promise<unknown> => {
    const input = args as Record<string, unknown>;
    if (command === 'local_ai_bind_principal') {
      if (input.principalId === null) {
        principal = null;
        if (!running) return;
        // The helper ends a session only after its document work.
        await Promise.race([Promise.allSettled([...queues.values()]), stopped]);
        replicas.clear();
        stream = undefined;
        return;
      }
      await ensure();
      if (principal !== input.principalId) {
        replicas.clear();
        stream = undefined;
      }
      principal = input.principalId as string;
      return;
    }
    if (command === 'local_agent_document_subscribe') {
      await ensure();
      stream = { channel: input.channel as Channel, sequence: 0 };
      return;
    }
    if (command === 'local_agent_rpc') {
      await ensure();
      const answer = (sequence: number, payload: unknown) =>
        (input.channel as Channel).onmessage({
          version: 1,
          requestId: input.requestId,
          sequence,
          payload,
        });
      answer(0, { kind: 'agent-rpc-head', status: 200, headers: {} });
      answer(1, { kind: 'agent-rpc-end' });
      return;
    }
    if (
      command !== 'local_agent_document' &&
      command !== 'local_agent_document_open'
    )
      return;
    const frame: Frame =
      command === 'local_agent_document'
        ? (input.frame as Frame)
        : {
            kind: 'document-open',
            ...readDocumentRecords(args as Uint8Array),
          };
    frames.push(
      `${frame.kind} ${frame.documentId}${frame.unused ? ' unused' : ''}`,
    );
    if (frame.kind === 'document-close' && !running)
      throw 'LOCAL_AI_UNAVAILABLE';
    await ensure();
    if (!principal) return { kind: 'error', code: 'UNAVAILABLE' };
    const key = keyOf(frame);
    const job = (queues.get(key) ?? Promise.resolve())
      .then(() => serve(frame))
      .catch((error: { code?: string }) => ({
        kind: 'error',
        code: error.code ?? 'UNAVAILABLE',
      }));
    queues.set(key, job);
    return Promise.race([job, stopped]);
  };
  return {
    host: createNativeLocalAgentHost(invoke as never, (onmessage) => ({
      onmessage,
    })),
    frames,
    replicas,
    set before(next: typeof before) {
      before = next;
    },
    /** The helper process ends: what it was asked fails and its stream closes. */
    crash() {
      const ended = stream;
      running = false;
      stream = undefined;
      replicas.clear();
      queues.clear();
      stop('LOCAL_AI_UNAVAILABLE');
      ended?.channel.onmessage({
        version: 1,
        requestId: 'updates',
        sequence: 0,
        payload: { kind: 'error', code: 'UNAVAILABLE' },
      });
    },
    /** An agent write the helper accepted. The returned function sends what is still held back. */
    accept(
      frame: { documentId: string; libraryId: string },
      change: (doc: Y.Doc) => void,
      {
        parts = 1,
        sent = parts,
      }: {
        parts?: number;
        /** Parts that leave at once. */ sent?: number;
      } = {},
    ) {
      const key = keyOf(frame);
      const replica = replicas.get(key) ?? new Y.Doc();
      const had = Y.encodeStateVector(replica);
      change(replica);
      const update = Y.encodeStateAsUpdate(replica, had);
      journal.set(key, [...(journal.get(key) ?? []), update]);
      const write = { kind: 'write', ...frame };
      publish(write, update, parts, [0, sent]);
      return () => publish(write, update, parts, [sent, parts]);
    },
  };
}
