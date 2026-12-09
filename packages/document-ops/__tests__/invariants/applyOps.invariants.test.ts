import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  applyOps,
  CompactDocumentState,
  decodeSnapshot,
  encodeBase64,
  encodeSnapshot,
  ENTITY_KINDS,
  OWNER_RULES,
  replayBatch,
  type ClientBatch,
  type DocumentOp,
} from '../../src';
import { arbitraryBatches } from './_arbitraries';

interface Accepted {
  readonly batch: ClientBatch;
  readonly seq: number;
}

/** Run every batch through `applyOps` in order; keep what was accepted. */
function sequence(batches: readonly DocumentOp[][]): {
  state: CompactDocumentState;
  accepted: Accepted[];
  rejectedUnchanged: boolean;
} {
  const state = new CompactDocumentState();
  const accepted: Accepted[] = [];
  let rejectedUnchanged = true;
  batches.forEach((ops, i) => {
    const batch: ClientBatch = { opId: `b${i}`, baseSeq: state.headSeq, ops };
    const before = state.canonicalCells();
    const seq = state.headSeq + 1;
    const result = applyOps(state, batch, seq);
    if (result.status === 'accepted') accepted.push({ batch, seq });
    else if (state.canonicalCells() !== before || state.headSeq !== seq - 1)
      rejectedUnchanged = false;
  });
  return { state, accepted, rejectedUnchanged };
}

describe('applyOps invariants', () => {
  it.prop([
    arbitraryBatches,
    fc.infiniteStream(fc.double({ min: 0, max: 1, noNaN: true })),
  ])(
    'replaying accepted batches in any order converges on the same cells',
    (batches, randoms) => {
      const { state, accepted } = sequence(batches);
      const order = accepted.map((entry) => ({
        entry,
        key: randoms.next().value as number,
      }));
      order.sort((a, b) => a.key - b.key);
      const replica = new CompactDocumentState();
      for (const { entry } of order)
        replayBatch(replica, entry.batch, entry.seq);
      expect(replica.canonicalCells()).toBe(state.canonicalCells());
      // Duplicate delivery changes nothing.
      for (const { entry } of order)
        replayBatch(replica, entry.batch, entry.seq);
      expect(replica.canonicalCells()).toBe(state.canonicalCells());
    },
  );

  it.prop([arbitraryBatches])(
    'batch rejection is atomic and accepted placements keep valid, acyclic ownership',
    (batches) => {
      const { state, rejectedUnchanged } = sequence(batches);
      expect(rejectedUnchanged).toBe(true);
      for (const kind of ENTITY_KINDS) {
        const rule = OWNER_RULES[kind];
        if (rule === null) continue;
        for (const id of state.ids(kind)) {
          const raw = state.get(kind, id, rule.key);
          if (rule.required) expect(raw).toBeDefined();
          const owner = state.ownerOf(kind, id);
          if (owner === null) {
            if (raw !== undefined) expect(rule.parents).toContain(null);
            continue;
          }
          expect(rule.parents).toContain(owner.kind);
          expect(state.exists(owner.kind, owner.id)).toBe(true);
          const seen = new Set<string>([`${kind}/${id}`]);
          let current = state.ownerOf(kind, id);
          while (current !== null) {
            expect(seen.has(`${current.kind}/${current.id}`)).toBe(false);
            seen.add(`${current.kind}/${current.id}`);
            current = state.ownerOf(current.kind, current.id);
          }
        }
      }
    },
  );

  it.prop([arbitraryBatches])(
    'no accepted write lands inside a deleted subtree, except a delete',
    (batches) => {
      const state = new CompactDocumentState();
      batches.forEach((ops, i) => {
        const deletedBefore = new Set<string>();
        const tombstonedBefore = new Set<string>();
        for (const kind of ENTITY_KINDS)
          for (const id of state.ids(kind)) {
            if (state.isDeleted(kind, id)) deletedBefore.add(`${kind}/${id}`);
            if (state.isTombstoned(kind, id))
              tombstonedBefore.add(`${kind}/${id}`);
          }
        const result = applyOps(
          state,
          { opId: `b${i}`, baseSeq: state.headSeq, ops },
          state.headSeq + 1,
        );
        if (result.status !== 'accepted') return;
        // Until the batch restores something, every op on a deleted entity deletes or restores.
        for (const op of ops) {
          const kind = op.op === 'text' ? 'node' : op.kind;
          const isDeleteOrRestore =
            op.op === 'tombstone' ||
            (op.op === 'set' && op.key === 'sys:tombstone');
          // A tombstoned entity may be relocated (its owner key) before a restore.
          const isRelocation =
            op.op === 'set' &&
            op.key === OWNER_RULES[kind]?.key &&
            tombstonedBefore.has(`${kind}/${op.id}`);
          if (deletedBefore.has(`${kind}/${op.id}`))
            expect(isDeleteOrRestore || isRelocation).toBe(true);
          if (op.op === 'set' && op.key === 'sys:tombstone') break;
        }
      });
    },
  );

  it.prop([arbitraryBatches, arbitraryBatches])(
    'a clone holds the same cells as an encode with clocks, and moves on its own',
    (batches, later) => {
      const { state } = sequence(batches);
      const clone = state.clone();
      const before = state.canonicalCells();
      expect(clone.canonicalCells()).toBe(
        decodeSnapshot(
          encodeSnapshot(state, { clocks: true }),
        ).canonicalCells(),
      );
      later.forEach((ops, i) => {
        applyOps(
          clone,
          { opId: `later${i}`, baseSeq: clone.headSeq, ops },
          clone.headSeq + 1,
        );
      });
      expect(state.canonicalCells()).toBe(before);
    },
  );

  it.prop([arbitraryBatches])(
    'a snapshot round-trips the live view',
    (batches) => {
      const { state } = sequence(batches);
      const encoded = encodeSnapshot(state);
      const decoded = decodeSnapshot(encoded);
      expect(decoded.headSeq).toBe(state.headSeq);
      expect(encodeSnapshot(decoded)).toEqual(encoded);
      for (const kind of ENTITY_KINDS) {
        for (const id of state.ids(kind)) {
          expect(Object.fromEntries(decoded.props(kind, id))).toEqual(
            Object.fromEntries(state.props(kind, id)),
          );
        }
      }
      for (const id of state.ids('node'))
        expect(decoded.textUpdates(id)).toEqual(state.textUpdates(id));
      // Settling in place is what a decode produces.
      state.settle(state.headSeq);
      expect(state.canonicalCells()).toBe(decoded.canonicalCells());
    },
  );
});

it.prop([fc.uint8Array({ maxLength: 64 })])('base64 round-trips', (bytes) => {
  expect(encodeBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
});
