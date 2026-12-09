import * as Y from 'yjs';
import { generateId } from '@repo/shared';
import {
  CommentValidationError,
  MAX_COMMENT_BODY_LENGTH,
  type CommentAnchor,
  type CommentAuthor,
  type CommentHandoff,
  type CommentHandoffStatus,
  type CommentMessage,
  type CommentThread,
  type CommentThreadStatus,
} from './commentTypes';

/**
 * The origin of every comment write. It is never registered with `Undo`, and
 * the `comments` root is outside history's roots, so Cmd+Z neither removes nor
 * restores a comment.
 */
export const COMMENTS_ORIGIN = Object.freeze({ kind: 'comments' as const });

/** Runs `fn` as one document transaction, through the document's write guard. */
export type CommentTransact = (fn: () => void) => void;

const MESSAGES = 'messages';

/**
 * Comment threads over the document's `comments` root:
 * `Y.Map<threadId, Y.Map>`, each thread holding its messages as
 * `Y.Map<messageId, Y.Map>` so concurrent replies merge.
 *
 * Reads are snapshots, rebuilt once after each change and reference-stable
 * until the next one. Values written by a peer are read defensively: a thread
 * or message that does not have the expected shape is left out.
 */
export class CommentStore {
  private snapshot: readonly CommentThread[] | null = null;
  private readonly byPage = new Map<string, readonly CommentThread[]>();
  private readonly listeners = new Set<() => void>();
  private readonly onChange = () => {
    this.snapshot = null;
    this.byPage.clear();
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[comments] listener failed', error);
      }
    }
  };

  private readonly root: Y.Map<unknown>;
  private readonly transact: CommentTransact;
  private readonly now: () => number;

  constructor(
    root: Y.Map<unknown>,
    transact: CommentTransact,
    now: () => number = Date.now,
  ) {
    this.root = root;
    this.transact = transact;
    this.now = now;
    root.observeDeep(this.onChange);
  }

  /** Stops observing the document. The store must not be used afterwards. */
  dispose(): void {
    this.root.unobserveDeep(this.onChange);
    this.listeners.clear();
    this.snapshot = null;
    this.byPage.clear();
  }

  /** Every thread, or one page's; the same array until the next change. */
  listThreads(pageId?: string): readonly CommentThread[] {
    const all = this.threads();
    if (pageId === undefined) return all;
    let page = this.byPage.get(pageId);
    if (!page) {
      page = all.filter((thread) => thread.anchor.pageId === pageId);
      this.byPage.set(pageId, page);
    }
    return page;
  }

  getThread(id: string): CommentThread | undefined {
    return this.threads().find((thread) => thread.id === id);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  createThread(input: {
    anchor: CommentAnchor;
    body: string;
    author: CommentAuthor;
  }): string {
    const anchor = validAnchor(input.anchor);
    const body = validBody(input.body);
    const threadId = generateId();
    const messageId = generateId();
    const createdAt = this.now();
    this.transact(() => {
      const thread = new Y.Map<unknown>();
      thread.set('id', threadId);
      thread.set('anchor', anchor);
      thread.set('createdAt', createdAt);
      thread.set('createdBy', authorValue(input.author));
      thread.set('status', 'open');
      // The thread's own message, first whatever any peer's clock says.
      thread.set('rootMessageId', messageId);
      const messages = new Y.Map<unknown>();
      messages.set(
        messageId,
        messageMap(messageId, input.author, body, createdAt, undefined),
      );
      thread.set(MESSAGES, messages);
      this.root.set(threadId, thread);
    });
    return threadId;
  }

  reply(
    threadId: string,
    input: { body: string; author: CommentAuthor; handoff?: CommentHandoff },
  ): string {
    const body = validBody(input.body);
    const messages = this.requireMessages(threadId);
    const messageId = generateId();
    const createdAt = this.now();
    this.transact(() => {
      messages.set(
        messageId,
        messageMap(messageId, input.author, body, createdAt, input.handoff),
      );
    });
    return messageId;
  }

  editMessage(
    threadId: string,
    messageId: string,
    body: string,
    by: CommentAuthor,
  ): void {
    const text = validBody(body);
    const message = this.requireOwnMessage(threadId, messageId, by);
    // Saving what is already there is not an edit.
    if (message.get('body') === text) return;
    this.transact(() => {
      message.set('body', text);
      message.set('editedAt', this.now());
    });
  }

  /**
   * Deleting a thread's first message deletes the thread; deleting a reply
   * leaves it in place, emptied, so the conversation keeps its shape.
   */
  deleteMessage(threadId: string, messageId: string, by: CommentAuthor): void {
    const message = this.requireOwnMessage(threadId, messageId, by);
    const first = this.getThread(threadId)?.messages[0];
    this.transact(() => {
      if (first?.id === messageId) {
        this.root.delete(threadId);
        return;
      }
      message.set('deleted', true);
      message.set('body', '');
      message.delete('handoff');
    });
  }

  /** Records how an agent hand-off went, and optionally rewrites its message. */
  setHandoffStatus(
    threadId: string,
    messageId: string,
    status: CommentHandoffStatus,
    body?: string,
  ): void {
    const message = this.requireMessage(threadId, messageId);
    const handoff = readHandoff(message.get('handoff'));
    if (!handoff) throw missing(`message ${messageId} carries no hand-off`);
    const text = body === undefined ? undefined : validBody(body);
    this.transact(() => {
      message.set('handoff', { ...handoff, status });
      if (text !== undefined) message.set('body', text);
    });
  }

  setStatus(
    threadId: string,
    status: CommentThreadStatus,
    by: CommentAuthor,
  ): void {
    const thread = this.requireThread(threadId);
    this.transact(() => {
      thread.set('status', status);
      if (status === 'resolved') {
        thread.set('resolvedAt', this.now());
        thread.set('resolvedBy', authorValue(by));
      } else {
        thread.delete('resolvedAt');
        thread.delete('resolvedBy');
      }
    });
  }

  private threads(): readonly CommentThread[] {
    if (this.snapshot) return this.snapshot;
    const threads: CommentThread[] = [];
    for (const [id, value] of this.root) {
      const thread = readThread(id, value);
      if (thread) threads.push(thread);
    }
    threads.sort(byCreatedThenId);
    this.snapshot = threads;
    return threads;
  }

  private requireThread(threadId: string): Y.Map<unknown> {
    const thread = this.root.get(threadId);
    if (!(thread instanceof Y.Map) || !readThread(threadId, thread))
      throw missing(`thread ${threadId} does not exist`);
    return thread;
  }

  private requireMessages(threadId: string): Y.Map<unknown> {
    return this.requireThread(threadId).get(MESSAGES) as Y.Map<unknown>;
  }

  private requireMessage(threadId: string, messageId: string): Y.Map<unknown> {
    const message = this.requireMessages(threadId).get(messageId);
    if (!(message instanceof Y.Map) || !readMessage(messageId, message))
      throw missing(`message ${messageId} does not exist`);
    return message;
  }

  private requireOwnMessage(
    threadId: string,
    messageId: string,
    by: CommentAuthor,
  ): Y.Map<unknown> {
    const message = this.requireMessage(threadId, messageId);
    const author = readAuthor(message.get('author'));
    if (!author || !sameAuthor(author, by))
      throw new CommentValidationError(
        'not-author',
        'Only the author can change this message.',
      );
    return message;
  }
}

function missing(message: string): CommentValidationError {
  return new CommentValidationError('missing', message);
}

function validBody(body: string): string {
  const text = typeof body === 'string' ? body.trim() : '';
  if (text.length === 0)
    throw new CommentValidationError('empty', 'A comment cannot be empty.');
  if (text.length > MAX_COMMENT_BODY_LENGTH)
    throw new CommentValidationError(
      'too-long',
      `A comment can be at most ${MAX_COMMENT_BODY_LENGTH} characters.`,
    );
  return text;
}

function validAnchor(anchor: CommentAnchor): CommentAnchor {
  const read = readAnchor(anchor);
  if (!read)
    throw new CommentValidationError(
      'anchor',
      'The comment anchor is invalid.',
    );
  return read;
}

function messageMap(
  id: string,
  author: CommentAuthor,
  body: string,
  createdAt: number,
  handoff: CommentHandoff | undefined,
): Y.Map<unknown> {
  const message = new Y.Map<unknown>();
  message.set('id', id);
  message.set('author', authorValue(author));
  message.set('body', body);
  message.set('createdAt', createdAt);
  if (handoff) {
    const value = readHandoff(handoff);
    if (!value)
      throw new CommentValidationError('missing', 'The hand-off is invalid.');
    message.set('handoff', value);
  }
  return message;
}

function authorValue(author: CommentAuthor): CommentAuthor {
  const read = readAuthor(author);
  if (!read)
    throw new CommentValidationError(
      'missing',
      'The comment author is invalid.',
    );
  return read;
}

function sameAuthor(a: CommentAuthor, b: CommentAuthor): boolean {
  if (a.kind === 'agent' || b.kind === 'agent') return a.kind === b.kind;
  return a.accountId === b.accountId;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function readAnchor(value: unknown): CommentAnchor | null {
  if (!isRecord(value) || !isId(value.pageId)) return null;
  if (value.kind === 'point') {
    if (!isFiniteNumber(value.x) || !isFiniteNumber(value.y)) return null;
    return { kind: 'point', pageId: value.pageId, x: value.x, y: value.y };
  }
  if (value.kind === 'node') {
    const { offsetX, offsetY, fallbackX, fallbackY } = value;
    if (
      !isId(value.nodeId) ||
      !isFiniteNumber(offsetX) ||
      !isFiniteNumber(offsetY) ||
      !isFiniteNumber(fallbackX) ||
      !isFiniteNumber(fallbackY)
    )
      return null;
    return {
      kind: 'node',
      pageId: value.pageId,
      nodeId: value.nodeId,
      offsetX,
      offsetY,
      fallbackX,
      fallbackY,
    };
  }
  return null;
}

function readAuthor(value: unknown): CommentAuthor | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'agent') return { kind: 'agent' };
  if (
    value.kind === 'person' &&
    isId(value.accountId) &&
    typeof value.name === 'string'
  )
    return { kind: 'person', accountId: value.accountId, name: value.name };
  return null;
}

const HANDOFF_STATUSES: ReadonlySet<unknown> = new Set([
  'running',
  'completed',
  'failed',
  'cancelled',
]);

function readHandoff(value: unknown): CommentHandoff | null {
  if (
    !isRecord(value) ||
    !isId(value.sessionId) ||
    !isId(value.turnId) ||
    !HANDOFF_STATUSES.has(value.status)
  )
    return null;
  return {
    sessionId: value.sessionId,
    turnId: value.turnId,
    status: value.status as CommentHandoffStatus,
  };
}

function readMessage(id: string, value: unknown): CommentMessage | null {
  if (!(value instanceof Y.Map)) return null;
  const author = readAuthor(value.get('author'));
  const body = value.get('body');
  const createdAt = value.get('createdAt');
  if (!author || typeof body !== 'string' || !isFiniteNumber(createdAt))
    return null;
  const editedAt = value.get('editedAt');
  const deleted = value.get('deleted') === true;
  const handoff = readHandoff(value.get('handoff'));
  return {
    id,
    author,
    body: deleted ? '' : body,
    createdAt,
    ...(isFiniteNumber(editedAt) ? { editedAt } : {}),
    ...(deleted ? { deleted: true as const } : {}),
    ...(handoff && !deleted ? { handoff } : {}),
  };
}

function readThread(id: string, value: unknown): CommentThread | null {
  if (!(value instanceof Y.Map)) return null;
  const anchor = readAnchor(value.get('anchor'));
  const createdAt = value.get('createdAt');
  const createdBy = readAuthor(value.get('createdBy'));
  const messagesMap = value.get(MESSAGES);
  if (
    !anchor ||
    !isFiniteNumber(createdAt) ||
    !createdBy ||
    !(messagesMap instanceof Y.Map)
  )
    return null;
  const messages: CommentMessage[] = [];
  for (const [messageId, message] of messagesMap) {
    const read = readMessage(messageId, message);
    if (read) messages.push(read);
  }
  if (messages.length === 0) return null;
  messages.sort(byCreatedThenId);
  // The root opens the thread; replies follow it, by clock. Threads written
  // before the root was recorded fall back to clock order alone.
  const rootId = value.get('rootMessageId');
  const rootIndex = messages.findIndex((message) => message.id === rootId);
  if (rootIndex > 0) messages.unshift(...messages.splice(rootIndex, 1));
  const resolved = value.get('status') === 'resolved';
  const resolvedAt = value.get('resolvedAt');
  const resolvedBy = readAuthor(value.get('resolvedBy'));
  return {
    id,
    anchor,
    createdAt,
    createdBy,
    status: resolved ? 'resolved' : 'open',
    ...(resolved && isFiniteNumber(resolvedAt) ? { resolvedAt } : {}),
    ...(resolved && resolvedBy ? { resolvedBy } : {}),
    messages,
  };
}

function byCreatedThenId(
  a: { createdAt: number; id: string },
  b: { createdAt: number; id: string },
): number {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
