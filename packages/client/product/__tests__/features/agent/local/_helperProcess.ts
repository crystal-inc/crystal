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
type RpcFrame = { path: string; body: string; libraryId?: string };
type TurnStatus = 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
type HelperTurn = { turnId: string; status: TurnStatus; code?: string };
type HelperChat = {
  readonly sessionId: string;
  readonly key: string;
  readonly documentId: string;
  readonly createdAt: string;
  readonly turns: HelperTurn[];
};
const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));
const text = (value: Uint8Array) => Buffer.from(value).toString('base64');

/**
 * The native process and the helper behind it, as the shell and the helper act:
 * any frame but a close or an unbind starts a stopped helper, a stopped helper
 * refuses a close, frames of one document run in order, and an accepted agent
 * write stays in the helper's journal and is replayed into every new replica. Its chats
 * outlive a stop too: a file closed under a running turn fails that turn as `interrupted`,
 * unless the close says the app is quitting (`preserveTurns`), and a turn a stopped helper
 * left running goes on once its file is open again.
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
  const chats = new Map<string, HelperChat>();
  const calls: string[] = [];
  /** Holds or refuses an agent request before the helper serves it. */
  let beforeRpc: (procedure: string) => Promise<void> | void = () => {};
  const turnOf = (turnId: string) => {
    for (const chat of chats.values())
      for (const turn of chat.turns)
        if (turn.turnId === turnId) return { chat, turn };
    throw new Error(`No turn ${turnId}`);
  };
  const summary = (chat: HelperChat) => {
    const last = chat.turns.at(-1);
    return {
      sessionId: chat.sessionId,
      documentId: chat.documentId,
      model: {
        id: 'device:claude-code:sonnet',
        executionLocation: 'device',
        canPauseTurn: true,
      },
      title: null,
      lastTurn: last ? { turnId: last.turnId, status: last.status } : null,
      createdAt: chat.createdAt,
    };
  };
  /** What the agent router answers; undefined: an empty body, `null`: a stream left open. */
  const route = (
    procedure: string,
    key: string,
    input: Record<string, string>,
  ): unknown => {
    if (procedure === 'createSession') {
      const chat: HelperChat = {
        sessionId: `chat-${chats.size + 1}`,
        key,
        documentId: input.documentId!,
        createdAt: `2026-10-30T10:00:0${chats.size}.000Z`,
        turns: [],
      };
      chats.set(chat.sessionId, chat);
      return summary(chat);
    }
    if (procedure === 'listSessions')
      return {
        sessions: [...chats.values()]
          .filter((chat) => chat.key === key)
          .map(summary),
      };
    if (procedure === 'sendMessage') {
      const chat = chats.get(input.sessionId!)!;
      if (!replicas.has(chat.key)) throw new Error('Document not open');
      const turn: HelperTurn = {
        turnId: `${chat.sessionId}-turn-${chat.turns.length + 1}`,
        status: 'running',
      };
      chat.turns.push(turn);
      return { turnId: turn.turnId };
    }
    if (procedure === 'pauseTurn' || procedure === 'cancelTurn') {
      const { turn } = turnOf(input.turnId!);
      if (turn.status !== 'running') return { result: 'already-ended' };
      turn.status = procedure === 'pauseTurn' ? 'paused' : 'cancelled';
      return { result: 'requested' };
    }
    if (procedure === 'resumeTurn') {
      turnOf(input.turnId!).turn.status = 'running';
      return { result: 'requested' };
    }
    return procedure === 'requests' || procedure === 'eventsMany'
      ? null
      : undefined;
  };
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
      if (!frame.preserveTurns)
        for (const chat of chats.values())
          for (const turn of chat.turns)
            if (chat.key === key && turn.status === 'running') {
              turn.status = 'failed';
              turn.code = 'interrupted';
            }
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
      const request = input.request as RpcFrame;
      const procedure = request.path.split('/').pop()!;
      calls.push(procedure);
      await beforeRpc(procedure);
      const sent = bytes(request.body);
      const args = (
        sent.length ? JSON.parse(new TextDecoder().decode(sent)) : {}
      ) as { json?: Record<string, string> };
      const documentId =
        args.json?.documentId ??
        chats.get(args.json?.sessionId ?? '')?.documentId ??
        '';
      const body = route(
        procedure,
        keyOf({ documentId, libraryId: request.libraryId }),
        args.json ?? {},
      );
      if (body === null) {
        answer(0, {
          kind: 'agent-rpc-head',
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
        return;
      }
      answer(0, {
        kind: 'agent-rpc-head',
        status: 200,
        headers: body ? { 'content-type': 'application/json' } : {},
      });
      if (body)
        answer(1, {
          kind: 'agent-rpc-chunk',
          data: Buffer.from(JSON.stringify({ json: body })).toString('base64'),
        });
      answer(body ? 2 : 1, { kind: 'agent-rpc-end' });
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
    /** The agent procedures asked for, in order. */
    calls,
    set beforeRpc(next: typeof beforeRpc) {
      beforeRpc = next;
    },
    /** The turn as the helper's journal has it. */
    turn: (turnId: string): HelperTurn => ({ ...turnOf(turnId).turn }),
    /** The agent draws and is done; refused once its turn ended some other way. */
    finishTurn(turnId: string, change: (doc: Y.Doc) => void) {
      const { chat, turn } = turnOf(turnId);
      if (turn.status !== 'running') return;
      const [libraryId, documentId] = chat.key.split('/') as [string, string];
      this.accept({ documentId, libraryId }, change);
      turn.status = 'completed';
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
