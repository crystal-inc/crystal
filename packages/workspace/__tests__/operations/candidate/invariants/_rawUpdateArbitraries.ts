/**
 * fast-check arbitraries for raw workspace updates: ordinary edits, writes into
 * the server-write-only root, sequence content in a root, unknown roots, and
 * updates whose dependencies the authority does not have.
 */
import fc from 'fast-check';
import * as Y from 'yjs';
import { DESIGN_AGENT_COMMITS } from '../../../../src/design-document/workspaceRoots';

export type RawUpdateOp =
  | {
      kind: 'set';
      root: 'pluginData' | 'meta' | 'pages';
      key: string;
      value: number;
    }
  | {
      kind: 'nestedSet';
      root: 'pluginData' | typeof DESIGN_AGENT_COMMITS;
      key: string;
    }
  | { kind: 'textInsert'; at: number; text: string }
  | { kind: 'textDelete'; at: number; length: number }
  | {
      kind: 'deleteKey';
      root: 'pluginData' | typeof DESIGN_AGENT_COMMITS;
      key: string;
    }
  | { kind: 'clear'; root: 'pluginData' | typeof DESIGN_AGENT_COMMITS }
  | { kind: 'rootSequence'; root: 'pluginData' | 'freshRoot' }
  | { kind: 'unknownRoot'; key: string };

const key = fc.constantFrom('a', 'b', 'nested', 'container');
const guardedRoot = fc.constantFrom(
  'pluginData' as const,
  DESIGN_AGENT_COMMITS,
);

export const rawUpdateOp: fc.Arbitrary<RawUpdateOp> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('set' as const),
      root: fc.constantFrom(
        'pluginData' as const,
        'meta' as const,
        'pages' as const,
      ),
      key,
      value: fc.integer(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('nestedSet' as const),
      root: guardedRoot,
      key,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('textInsert' as const),
      at: fc.nat(20),
      text: fc.string({ minLength: 1, maxLength: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('textDelete' as const),
      at: fc.nat(20),
      length: fc.integer({ min: 1, max: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('deleteKey' as const),
      root: guardedRoot,
      key,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('clear' as const),
      root: guardedRoot,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('rootSequence' as const),
      root: fc.constantFrom('pluginData' as const, 'freshRoot' as const),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('unknownRoot' as const), key }),
  },
);

/** A raw update: optional history the authority never received, then the edits it is sent. */
export const rawUpdateScript = fc.record({
  unsharedHistory: fc.array(rawUpdateOp, { maxLength: 3 }),
  ops: fc.array(rawUpdateOp, { minLength: 1, maxLength: 8 }),
});

function container(doc: Y.Doc, root: string): Y.Map<unknown> {
  const map = doc.getMap<unknown>(root);
  const existing = map.get('container');
  if (existing instanceof Y.Map) return existing as Y.Map<unknown>;
  const created = new Y.Map<unknown>();
  map.set('container', created);
  return created;
}

function text(doc: Y.Doc): Y.Text {
  const holder = container(doc, 'pluginData');
  const existing = holder.get('text');
  if (existing instanceof Y.Text) return existing;
  const created = new Y.Text();
  holder.set('text', created);
  return created;
}

export function applyRawUpdateOp(doc: Y.Doc, op: RawUpdateOp): void {
  switch (op.kind) {
    case 'set':
      doc.getMap<unknown>(op.root).set(`probe-${op.key}`, op.value);
      return;
    case 'nestedSet':
      container(doc, op.root).set(op.key, 'value');
      return;
    case 'textInsert': {
      const target = text(doc);
      target.insert(Math.min(op.at, target.length), op.text);
      return;
    }
    case 'textDelete': {
      const target = text(doc);
      const at = Math.min(op.at, target.length);
      target.delete(at, Math.min(op.length, target.length - at));
      return;
    }
    case 'deleteKey':
      doc.getMap<unknown>(op.root).delete(op.key);
      return;
    case 'clear':
      doc.getMap<unknown>(op.root).clear();
      return;
    case 'rootSequence':
      doc
        .getArray<unknown>(
          op.root === 'freshRoot' ? 'freshSequenceRoot' : op.root,
        )
        .push(['item']);
      return;
    case 'unknownRoot':
      doc.getMap<unknown>('attackerUnknownRoot').set(op.key, 1);
  }
}
