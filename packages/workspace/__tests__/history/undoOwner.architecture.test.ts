/**
 * Architecture invariant: undo, redo and atomic rollback are performed by the
 * store-agnostic `HistoryManager`. No production module constructs a
 * `Y.UndoManager` or reaches for one through `doc.undo`.
 *
 * The one allowed construction is the Yjs store's own restoration primitive
 * (`@repo/engine`'s `crdt/yjsHistory.ts`, `YjsHistoryTarget.undoWith`): a
 * throwaway manager, never registered with the document, that performs one
 * Yjs redo of exactly the items a history step names — Yjs exports no other
 * way to redo an item — and the same per text body (`scene/textBodyStore.ts`,
 * a body document's own revert of one recorded change, as the plan has text
 * steps use the body's own undo machinery). The differential test's oracle
 * lives in `__tests__/`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const repo = join(__dirname, '../../../..');
const roots = [
  'packages/workspace/src',
  'packages/engine/src',
  'packages/renderer/src',
  'packages/crystal-format/src',
  'packages/client/product/src',
  'apps/web/src',
  'apps/native/src',
];
const allowed = new Set([
  'packages/engine/src/crdt/yjsHistory.ts',
  'packages/engine/src/scene/textBodyStore.ts',
]);

function* sources(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.(ts|tsx)$/.test(entry)) yield path;
  }
}

describe('undo owner', () => {
  it('no production module constructs or reaches a Y.UndoManager', () => {
    const offenders: string[] = [];
    for (const root of roots)
      for (const file of sources(join(repo, root))) {
        const name = relative(repo, file);
        const text = readFileSync(file, 'utf8');
        if (
          /new\s+Y\.UndoManager\b|new\s+UndoManager\b/.test(text) &&
          !allowed.has(name)
        )
          offenders.push(`${name}: constructs a Y.UndoManager`);
        if (/\bundo\.manager\b/.test(text))
          offenders.push(`${name}: reads doc.undo.manager`);
      }
    expect(offenders).toEqual([]);
  });
});
