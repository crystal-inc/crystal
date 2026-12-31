/**
 * The Tokens list keeps its order through edits, Undo and other writers, on
 * both stores a document can live in.
 */
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { parseTokenId } from '@repo/engine/tokens';
import { CompactLoopbackServer, type WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function put(doc: WorkspaceDoc, id: string, path: string, source = '1px') {
  const tokenId = parseTokenId(id);
  const written = doc.tokenStore.setToken('s', tokenId, {
    id: tokenId,
    setId: 's',
    path,
    name: path,
    type: 'dimension',
    value: { type: 'dimension', source },
  });
  expect(written.ok).toBe(true);
}

async function seed(doc: WorkspaceDoc) {
  await doc.atomic('Tokens', () => {
    doc.tokenStore.addSet({ id: 's', name: 'Set', tokens: {} });
    put(doc, '1', 'small');
    put(doc, '2', 'medium');
    put(doc, '3', 'large');
  });
  await flush();
}

/** One document open twice; `sync` carries everything `a` wrote to `b`. */
async function openPair(backend: 'yjs' | 'compact') {
  const workspaceId = `token-order-${backend}`;
  const source = await WorkspaceTesting.open({ workspaceId, backend });
  await seed(source);
  if (backend === 'yjs') {
    const b = await WorkspaceTesting.openFromUpdate(
      { workspaceId, backend },
      Y.encodeStateAsUpdate(source.ydoc),
    );
    const sync = () =>
      WorkspaceTesting.applyYUpdate(b, Y.encodeStateAsUpdate(source.ydoc));
    return { a: source, b, sync };
  }
  const snapshot = encodeSnapshot(source.compactDocument!.committed, {
    clocks: true,
  });
  await source.destroy();
  const transport = new CompactLoopbackServer({
    state: decodeSnapshot(snapshot),
  });
  const compact = { transport, snapshot };
  const a = await WorkspaceTesting.openCompact({ workspaceId, compact });
  const b = await WorkspaceTesting.openCompact({ workspaceId, compact });
  return { a, b, sync: () => transport.flush() };
}

const paths = (doc: WorkspaceDoc) => [
  ...doc.tokenStore.getFlatContext().keys(),
];
const SEEDED = ['small', 'medium', 'large'];

const EDITS: readonly [
  string,
  (doc: WorkspaceDoc) => void,
  readonly string[],
][] = [
  ['a value change', (doc) => put(doc, '1', 'small', '9px'), SEEDED],
  [
    'a rename',
    (doc) =>
      void doc.tokenStore.renameToken(parseTokenId('1'), 'small', 'tiny'),
    ['tiny', 'medium', 'large'],
  ],
  [
    'a removal',
    (doc) => void doc.tokenStore.removeToken(parseTokenId('2')),
    ['small', 'large'],
  ],
  ['an addition', (doc) => put(doc, '0', 'huge'), [...SEEDED, 'huge']],
];

describe.each(['yjs', 'compact'] as const)(
  'Token order on the %s store',
  (backend) => {
    it.each(EDITS)(
      'holds through %s, its undo and its redo',
      async (_name, edit, after) => {
        const workspaceId = `token-order-${backend}`;
        const doc = await WorkspaceTesting.open({ workspaceId, backend });
        try {
          await seed(doc);
          expect(paths(doc)).toEqual(SEEDED);
          await doc.atomic('Edit', () => edit(doc));
          expect(paths(doc)).toEqual(after);
          await doc.undo.undoAsync();
          expect(paths(doc)).toEqual(SEEDED);
          await doc.undo.redoAsync();
          expect(paths(doc)).toEqual(after);
        } finally {
          await doc.destroy();
        }
      },
    );

    it.each(EDITS)(
      'holds when another writer makes %s and undoes it',
      async (_name, edit, after) => {
        const { a, b, sync } = await openPair(backend);
        try {
          expect(paths(b)).toEqual(SEEDED);
          await a.atomic('Edit', () => edit(a));
          sync();
          expect(paths(b)).toEqual(after);
          await a.undo.undoAsync();
          sync();
          expect(paths(b)).toEqual(SEEDED);
        } finally {
          await Promise.all([a.destroy(), b.destroy()]);
        }
      },
    );
  },
);
