import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '../../src/testing';
import {
  CommentValidationError,
  type CommentAnchor,
  type CommentAuthor,
} from '../../src/comments/commentTypes';
import { CommentStore } from '../../src/comments/CommentStore';
import { inspectHydratedRootTypes } from '../../src/design-document/workspaceRoots';
import { inspectRawWorkspaceUpdateProtection } from '../../src/operations/candidate/rawWorkspaceUpdateProtection';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';

const ANA: CommentAuthor = { kind: 'person', accountId: 'ana', name: 'Ana' };
const BOB: CommentAuthor = { kind: 'person', accountId: 'bob', name: 'Bob' };
const POINT = (pageId: string): CommentAnchor => ({
  kind: 'point',
  pageId,
  x: 10,
  y: 20,
});

const opened: WorkspaceDoc[] = [];
async function open(id: string): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: id });
  opened.push(doc);
  return doc;
}
afterEach(async () => {
  for (const doc of opened.splice(0)) await doc.destroy();
});

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof CommentValidationError) return error.code;
    throw error;
  }
  return undefined;
}

describe('CommentStore', () => {
  it('creates a thread with its first message and lists it on its page', async () => {
    const doc = await open('comments-create');
    const id = doc.comments.createThread({
      anchor: POINT('p1'),
      body: '  Hi ',
      author: ANA,
    });
    const threads = doc.comments.listThreads('p1');
    expect(threads).toHaveLength(1);
    expect(threads[0]!.id).toBe(id);
    expect(threads[0]!.status).toBe('open');
    expect(threads[0]!.messages[0]!.body).toBe('Hi');
    expect(threads[0]!.messages[0]!.author).toEqual(ANA);
    expect(threads[0]!.anchor).toEqual(POINT('p1'));
    expect(doc.comments.listThreads('p2')).toEqual([]);
    // Snapshot is stable until a change.
    expect(doc.comments.listThreads()).toBe(doc.comments.listThreads());
    expect(doc.comments.listThreads('p1')).toBe(doc.comments.listThreads('p1'));
  });

  it('notifies subscribers on every change and stops after unsubscribe', async () => {
    const doc = await open('comments-subscribe');
    let calls = 0;
    const stop = doc.comments.subscribe(() => calls++);
    const id = doc.comments.createThread({
      anchor: POINT('p1'),
      body: 'a',
      author: ANA,
    });
    expect(calls).toBe(1);
    stop();
    doc.comments.reply(id, { body: 'b', author: BOB });
    expect(calls).toBe(1);
  });

  it('saving an unchanged message does not mark it edited', async () => {
    const doc = await open('comments-unchanged-edit');
    const threadId = doc.comments.createThread({
      anchor: POINT('p1'),
      body: 'first',
      author: ANA,
    });
    const messageId = doc.comments.getThread(threadId)!.messages[0]!.id;
    const revision = doc.getRevision();
    doc.comments.editMessage(threadId, messageId, '  first ', ANA);
    expect(doc.comments.getThread(threadId)!.messages[0]!.editedAt).toBeUndefined();
    expect(doc.getRevision()).toBe(revision);
  });

  it('replies, edits and deletes only by the author', async () => {
    const doc = await open('comments-author');
    const threadId = doc.comments.createThread({
      anchor: POINT('p1'),
      body: 'first',
      author: ANA,
    });
    const replyId = doc.comments.reply(threadId, { body: 'reply', author: BOB });
    expect(doc.comments.getThread(threadId)!.messages.map((m) => m.body)).toEqual([
      'first',
      'reply',
    ]);

    expect(
      codeOf(() => doc.comments.editMessage(threadId, replyId, 'x', ANA)),
    ).toBe('not-author');
    doc.comments.editMessage(threadId, replyId, 'edited', BOB);
    const edited = doc.comments.getThread(threadId)!.messages[1]!;
    expect(edited.body).toBe('edited');
    expect(edited.editedAt).toBeTypeOf('number');

    expect(
      codeOf(() => doc.comments.deleteMessage(threadId, replyId, ANA)),
    ).toBe('not-author');
    doc.comments.deleteMessage(threadId, replyId, BOB);
    const deleted = doc.comments.getThread(threadId)!.messages[1]!;
    expect(deleted.deleted).toBe(true);
    expect(deleted.body).toBe('');

    const firstId = doc.comments.getThread(threadId)!.messages[0]!.id;
    doc.comments.deleteMessage(threadId, firstId, ANA);
    expect(doc.comments.getThread(threadId)).toBeUndefined();
    expect(codeOf(() => doc.comments.reply(threadId, { body: 'x', author: ANA }))).toBe(
      'missing',
    );
  });

  it('rejects empty and over-long bodies', async () => {
    const doc = await open('comments-validate');
    const create = (body: string) => () =>
      doc.comments.createThread({ anchor: POINT('p1'), body, author: ANA });
    expect(codeOf(create(''))).toBe('empty');
    expect(codeOf(create('   '))).toBe('empty');
    expect(codeOf(create('a'.repeat(4001)))).toBe('too-long');
    expect(codeOf(create('a'.repeat(4000)))).toBeUndefined();
    expect(
      codeOf(() =>
        doc.comments.createThread({
          anchor: { kind: 'point', pageId: '', x: Number.NaN, y: 0 },
          body: 'x',
          author: ANA,
        }),
      ),
    ).toBe('anchor');
  });

  it('resolves and reopens', async () => {
    const doc = await open('comments-resolve');
    const id = doc.comments.createThread({
      anchor: POINT('p1'),
      body: 'x',
      author: ANA,
    });
    doc.comments.setStatus(id, 'resolved', BOB);
    let thread = doc.comments.getThread(id)!;
    expect(thread.status).toBe('resolved');
    expect(thread.resolvedBy).toEqual(BOB);
    expect(thread.resolvedAt).toBeTypeOf('number');
    doc.comments.setStatus(id, 'open', ANA);
    thread = doc.comments.getThread(id)!;
    expect(thread.status).toBe('open');
    expect(thread.resolvedBy).toBeUndefined();
    expect(thread.resolvedAt).toBeUndefined();
  });

  it('records and updates an agent hand-off message', async () => {
    const doc = await open('comments-handoff');
    const id = doc.comments.createThread({
      anchor: POINT('p1'),
      body: 'make it blue',
      author: ANA,
    });
    const messageId = doc.comments.reply(id, {
      body: 'Working on it…',
      author: { kind: 'agent' },
      handoff: { sessionId: 's', turnId: 't', status: 'running' },
    });
    doc.comments.setHandoffStatus(id, messageId, 'completed', 'Done.');
    const message = doc.comments.getThread(id)!.messages[1]!;
    expect(message.author).toEqual({ kind: 'agent' });
    expect(message.body).toBe('Done.');
    expect(message.handoff).toEqual({
      sessionId: 's',
      turnId: 't',
      status: 'completed',
    });
  });

  it('undo never touches comments', async () => {
    const doc = await open('comments-undo');
    const page = doc.getPages()[0]!;
    const node = createTestNode('rect');
    await doc.atomic('Add', () => page.sceneGraph.addNode(node));
    await doc.atomic('Move', () =>
      page.sceneGraph.updateComponent(node.id, 'transform', { x: 50 }),
    );
    const before = doc.undo.peekUndoLabel();
    expect(before).toBe('Move');
    const id = doc.comments.createThread({
      anchor: POINT(page.id),
      body: 'x',
      author: ANA,
    });
    expect(doc.undo.peekUndoLabel()).toBe(before);
    await doc.undo.undo();
    expect(page.sceneGraph.getNode(node.id)!.components.transform.x).not.toBe(
      50,
    );
    expect(doc.comments.getThread(id)).toBeDefined();
  });

  it('a document carrying the comments root hydrates and passes raw-update protection', async () => {
    const source = await open('comments-protect-source');
    const target = await open('comments-protect-target');
    Y.applyUpdate(target.ydoc, Y.encodeStateAsUpdate(source.ydoc));
    const vector = Y.encodeStateVector(source.ydoc);
    source.comments.createThread({
      anchor: POINT('p1'),
      body: 'x',
      author: ANA,
    });
    const update = Y.encodeStateAsUpdate(source.ydoc, vector);
    expect(inspectRawWorkspaceUpdateProtection(target, update)).toEqual({
      ok: true,
    });
    const fresh = new Y.Doc();
    Y.applyUpdate(fresh, Y.encodeStateAsUpdate(source.ydoc));
    expect(inspectHydratedRootTypes(fresh)).toBe('persisted');

    const reopened = await WorkspaceTesting.openFromUpdate(
      { workspaceId: 'comments-protect-reopen' },
      Y.encodeStateAsUpdate(source.ydoc),
    );
    opened.push(reopened);
    expect(reopened.comments.listThreads('p1')).toHaveLength(1);
  });

  it('keeps the first message first whatever a peer clock says', async () => {
    const doc = await open('comments-skew');
    let clock = 1_000;
    const store = new CommentStore(
      doc.ydoc.getMap('comments-skew-root'),
      (fn) => doc.ydoc.transact(fn),
      () => clock,
    );
    try {
      const id = store.createThread({ anchor: POINT('p1'), body: 'root', author: ANA });
      clock = 10; // a peer whose clock runs behind
      const replyId = store.reply(id, { body: 'early reply', author: BOB });
      expect(store.getThread(id)!.messages.map((m) => m.body)).toEqual(['root', 'early reply']);
      store.deleteMessage(id, replyId, BOB);
      expect(store.getThread(id)).toBeDefined();
      expect(store.getThread(id)!.messages[1]!.deleted).toBe(true);
    } finally {
      store.dispose();
    }
  });
});

