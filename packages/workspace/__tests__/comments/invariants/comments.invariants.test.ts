import { afterAll, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '../../../src/testing';
import type { CommentAuthor } from '../../../src/comments/commentTypes';
import type { WorkspaceDoc } from '../../../src/design-document/WorkspaceDoc';

const AUTHORS: readonly CommentAuthor[] = [
  { kind: 'person', accountId: 'ana', name: 'Ana' },
  { kind: 'person', accountId: 'bob', name: 'Bob' },
];

type Op =
  | { kind: 'reply'; side: 0 | 1 }
  | { kind: 'edit' | 'delete'; side: 0 | 1; pick: number }
  | { kind: 'resolve' | 'reopen'; side: 0 | 1 }
  | { kind: 'sync' };

const side = fc.constantFrom<0 | 1>(0, 1);
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('reply' as const), side }),
  fc.record({
    kind: fc.constantFrom('edit' as const, 'delete' as const),
    side,
    pick: fc.nat(20),
  }),
  fc.record({
    kind: fc.constantFrom('resolve' as const, 'reopen' as const),
    side,
  }),
  fc.record({ kind: fc.constant('sync' as const) }),
);

function sync(a: WorkspaceDoc, b: WorkspaceDoc): void {
  const toB = Y.encodeStateAsUpdate(a.ydoc, Y.encodeStateVector(b.ydoc));
  const toA = Y.encodeStateAsUpdate(b.ydoc, Y.encodeStateVector(a.ydoc));
  Y.applyUpdate(b.ydoc, toB, 'remote');
  Y.applyUpdate(a.ydoc, toA, 'remote');
}

const opened: WorkspaceDoc[] = [];
afterAll(async () => {
  for (const doc of opened.splice(0)) await doc.destroy();
});
let run = 0;

it.prop([fc.array(op, { maxLength: 40 })], { numRuns: 60 })(
  'peers converge on one thread and keep every reply that was not deleted',
  async (ops) => {
    run++;
    const a = await WorkspaceTesting.open({
      workspaceId: `comments-inv-a-${run}`,
    });
    const b = await WorkspaceTesting.open({
      workspaceId: `comments-inv-b-${run}`,
    });
    opened.push(a, b);
    sync(a, b);
    const docs = [a, b] as const;
    const threadId = a.comments.createThread({
      anchor: { kind: 'point', pageId: 'p1', x: 0, y: 0 },
      body: 'first',
      author: AUTHORS[0]!,
    });
    sync(a, b);

    const posted = new Map<string, 0 | 1>();
    const deleted = new Set<string>();
    for (const step of ops) {
      if (step.kind === 'sync') {
        sync(a, b);
        continue;
      }
      const doc = docs[step.side];
      const author = AUTHORS[step.side]!;
      if (step.kind === 'reply') {
        posted.set(
          doc.comments.reply(threadId, { body: `r${posted.size}`, author }),
          step.side,
        );
      } else if (step.kind === 'resolve' || step.kind === 'reopen') {
        doc.comments.setStatus(
          threadId,
          step.kind === 'resolve' ? 'resolved' : 'open',
          author,
        );
      } else if ('pick' in step) {
        const pick = step.pick;
        const own = doc.comments
          .getThread(threadId)!
          .messages.filter((m) => posted.get(m.id) === step.side && !m.deleted);
        const target = own[pick % Math.max(own.length, 1)];
        if (!target) continue;
        if (step.kind === 'edit')
          doc.comments.editMessage(threadId, target.id, `e${pick}`, author);
        else {
          doc.comments.deleteMessage(threadId, target.id, author);
          deleted.add(target.id);
        }
      }
    }
    sync(a, b);

    expect(a.comments.listThreads()).toEqual(b.comments.listThreads());
    const thread = a.comments.getThread(threadId)!;
    const live = new Set(
      thread.messages.filter((m) => !m.deleted).map((m) => m.id),
    );
    for (const id of posted.keys()) expect(live.has(id)).toBe(!deleted.has(id));
    const times = thread.messages.map((m) => m.createdAt);
    expect(times).toEqual([...times].sort((x, y) => x - y));
  },
);
