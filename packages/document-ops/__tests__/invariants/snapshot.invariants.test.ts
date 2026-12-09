import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  applyOps,
  CompactDocumentState,
  CompactSnapshotError,
  compactSnapshotVersion,
  decodeSnapshot,
  encodeSnapshot,
  encodeSnapshotV1,
  ENTITY_KINDS,
  openSnapshot,
  replayBatch,
  type ClientBatch,
} from '../../src';
import { arbitraryBatches } from './_arbitraries';
import { arbitraryState } from './_snapshotArbitraries';

/** Every created entity's present properties, compared with `Object.is` semantics (keeps -0). */
function liveView(state: CompactDocumentState): unknown[] {
  const out: unknown[] = [];
  for (const kind of ENTITY_KINDS) {
    for (const id of [...state.ids(kind)].sort())
      out.push([kind, id, [...state.props(kind, id)]]);
  }
  for (const id of [...state.text.keys()].sort())
    out.push(['text', id, state.textUpdates(id).map((bytes) => [...bytes])]);
  return out;
}

/** The page a node's placement chain reaches, or null (cycle, missing parent, no page). */
function pageOf(state: CompactDocumentState, nodeId: string): string | null {
  const seen = new Set<string>();
  let current = state.ownerOf('node', nodeId);
  while (current !== null && current.kind === 'node' && !seen.has(current.id)) {
    seen.add(current.id);
    current = state.ownerOf('node', current.id);
  }
  return current?.kind === 'page' ? current.id : null;
}

const settledCopy = (state: CompactDocumentState): CompactDocumentState => {
  const copy = decodeSnapshot(encodeSnapshot(state, { clocks: true }));
  copy.settle(copy.headSeq);
  return copy;
};

describe('CDS2 snapshot invariants', () => {
  it.prop([arbitraryState])(
    'a clocked snapshot decodes to identical cells, clocks and ABSENT cells included',
    (state) => {
      const bytes = encodeSnapshot(state, { clocks: true });
      const decoded = decodeSnapshot(bytes);
      expect(decoded.canonicalCells()).toBe(state.canonicalCells());
      expect(decoded.headSeq).toBe(state.headSeq);
      expect(liveView(decoded)).toEqual(liveView(state));
      // Deterministic, and a fixed point.
      expect(encodeSnapshot(state, { clocks: true })).toEqual(bytes);
      expect(encodeSnapshot(decoded, { clocks: true })).toEqual(bytes);
    },
  );

  it.prop([arbitraryState])(
    'a settled snapshot decodes to the state settled at its head',
    (state) => {
      const bytes = encodeSnapshot(state);
      const decoded = decodeSnapshot(bytes);
      const settled = settledCopy(state);
      expect(decoded.canonicalCells()).toBe(settled.canonicalCells());
      expect(liveView(decoded)).toEqual(liveView(state));
      expect(encodeSnapshot(state)).toEqual(bytes);
      expect(encodeSnapshot(decoded)).toEqual(bytes);
    },
  );

  it.prop([
    arbitraryState,
    fc.infiniteStream(fc.double({ min: 0, max: 1, noNaN: true })),
  ])(
    'loading pages lazily, in any order, ends in the same state as a whole decode',
    (state, randoms) => {
      for (const clocks of [false, true]) {
        const bytes = encodeSnapshot(state, { clocks });
        const whole = decodeSnapshot(bytes);
        const reader = openSnapshot(bytes);
        const order = reader.pageIds
          .map((id) => ({ id, key: randoms.next().value as number }))
          .sort((a, b) => a.key - b.key);
        for (const { id } of order) {
          expect(reader.isLoaded(id)).toBe(false);
          const before = new Set(reader.state.entities.node.keys());
          reader.loadPage(id);
          reader.loadPage(id); // idempotent
          expect(reader.isLoaded(id)).toBe(true);
          // Every node a page brings in reaches that page through its placements.
          for (const nodeId of reader.state.entities.node.keys())
            if (!before.has(nodeId)) expect(pageOf(whole, nodeId)).toBe(id);
        }
        expect(reader.loadAll().canonicalCells()).toBe(whole.canonicalCells());
      }
    },
  );

  it.prop([arbitraryState])(
    'CDS1 snapshots still decode, to what CDS2 decodes',
    (state) => {
      const v1 = encodeSnapshotV1(state);
      expect(compactSnapshotVersion(v1)).toBe(1);
      expect(compactSnapshotVersion(encodeSnapshot(state))).toBe(2);
      expect(decodeSnapshot(v1).canonicalCells()).toBe(
        decodeSnapshot(encodeSnapshot(state)).canonicalCells(),
      );
      const reader = openSnapshot(v1);
      expect(reader.pageIds).toEqual([]);
      expect(reader.loadAll().canonicalCells()).toBe(
        decodeSnapshot(v1).canonicalCells(),
      );
    },
  );

  it.prop([arbitraryBatches])(
    'a decoded clocked snapshot keeps last-writer-wins: later and replayed batches land identically',
    (batches) => {
      const state = new CompactDocumentState();
      const accepted: { batch: ClientBatch; seq: number }[] = [];
      batches.forEach((ops, i) => {
        const batch: ClientBatch = {
          opId: `b${i}`,
          baseSeq: state.headSeq,
          ops,
        };
        const seq = state.headSeq + 1;
        if (applyOps(state, batch, seq).status === 'accepted')
          accepted.push({ batch, seq });
      });
      const half = Math.floor(accepted.length / 2);
      const prefix = new CompactDocumentState();
      for (const { batch, seq } of accepted.slice(0, half))
        replayBatch(prefix, batch, seq);
      const restored = decodeSnapshot(encodeSnapshot(prefix, { clocks: true }));
      // Replaying EVERY batch — the old ones again, in reverse — converges on the original.
      for (const { batch, seq } of [...accepted].reverse())
        replayBatch(restored, batch, seq);
      expect(restored.canonicalCells()).toBe(state.canonicalCells());
    },
  );

  it.prop([
    arbitraryState,
    fc.array(fc.tuple(fc.nat(), fc.integer({ min: 0, max: 255 })), {
      minLength: 1,
      maxLength: 4,
    }),
    fc.nat(),
  ])(
    'corrupt or truncated bytes are refused with a CompactSnapshotError, never another failure',
    (state, flips, cut) => {
      for (const clocks of [false, true]) {
        const bytes = encodeSnapshot(state, { clocks });
        const corrupt = bytes.slice();
        for (const [at, byte] of flips)
          corrupt[4 + (at % Math.max(1, corrupt.length - 4))] = byte;
        for (const candidate of [
          corrupt,
          bytes.subarray(0, 4 + (cut % Math.max(1, bytes.length - 4))),
        ]) {
          try {
            decodeSnapshot(candidate);
          } catch (error) {
            expect(error).toBeInstanceOf(CompactSnapshotError);
          }
        }
      }
    },
  );
});
