import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../../src/testing';
import { createWorkspaceUpdateParts } from '../../../src/design-document/workspaceUpdateParts';

const EXISTING = ['e0', 'e1', 'e2', 'e3', 'e4', 'e5'];
const NEW = ['n0', 'n1', 'n2', 'n3'];

const fill = (r: number) => ({
  paint: { type: 'solid' as const, color: { r, g: 0, b: 0, a: 1 } },
  visible: true,
  opacity: 1,
});
const stroke = (r: number) => ({
  ...fill(r),
  position: 'inside' as const,
  weight: { kind: 'uniform' as const, value: 1 + r },
});

type Op =
  | { kind: 'name'; node: number; value: number }
  | { kind: 'x'; node: number; value: number }
  | { kind: 'fills'; node: number; value: number }
  | { kind: 'strokes'; node: number; value: number }
  | { kind: 'insertFill'; node: number; value: number }
  | { kind: 'removeFill'; node: number }
  | { kind: 'add'; node: number; parent: number }
  | { kind: 'remove'; node: number }
  | { kind: 'move'; node: number; parent: number };

const ids = [...EXISTING, ...NEW];
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constantFrom('name', 'x', 'fills', 'strokes', 'insertFill'), node: fc.nat(ids.length - 1), value: fc.nat(9) }) as fc.Arbitrary<Op>,
  fc.record({ kind: fc.constantFrom('removeFill', 'remove'), node: fc.nat(ids.length - 1) }) as fc.Arbitrary<Op>,
  fc.record({ kind: fc.constantFrom('add', 'move'), node: fc.nat(ids.length - 1), parent: fc.nat(ids.length) }) as fc.Arbitrary<Op>,
);

function run(graph: SceneGraph, step: Op): void {
  const id = ids[step.node]!;
  const node = graph.getNode(id);
  if (step.kind === 'add') {
    if (node) return;
    const parent = ids[step.parent];
    const created = createNode('frame', {
      transform: { x: step.node, y: 0, width: 10, height: 10 },
      fills: { fills: [fill(step.node / 10)] },
      strokes: { strokes: [stroke(step.node / 10)] },
    });
    created.id = id;
    graph.addNode(created, parent && graph.getNode(parent) ? parent : null);
    return;
  }
  if (!node) return;
  switch (step.kind) {
    case 'name':
      graph.updateNode(id, { name: `name ${step.value}` });
      return;
    case 'x':
      graph.updateComponent(id, 'transform', { x: step.value });
      return;
    case 'fills':
      // Replace every row: the old rows are deleted, new ones inserted.
      for (const row of node.components.fills?.fills ?? [])
        if (row.referenceId) graph.removeCollectionItem(id, 'fills', row.referenceId);
      graph.insertCollectionItem(id, 'fills', fill(step.value / 10));
      graph.insertCollectionItem(id, 'fills', fill(1));
      return;
    case 'strokes': {
      const first = node.components.strokes?.strokes[0]?.referenceId;
      if (first)
        graph.updateCollectionItem(id, 'strokes', first, {
          paint: fill(step.value / 10).paint,
          weight: { kind: 'uniform', value: step.value + 1 },
        });
      return;
    }
    case 'insertFill':
      graph.insertCollectionItem(id, 'fills', fill(step.value / 10), 0);
      return;
    case 'removeFill': {
      const first = node.components.fills?.fills[0]?.referenceId;
      if (first) graph.removeCollectionItem(id, 'fills', first);
      return;
    }
    case 'remove':
      graph.removeNode(id);
      return;
    case 'move': {
      const parent = ids[step.parent];
      if (parent === id) return;
      const target = parent && graph.getNode(parent) ? parent : null;
      if (target && graph.getAncestors(target).some((ancestor) => ancestor.id === id)) return;
      graph.moveNode(id, target);
    }
  }
}

/** A node's own content: everything the update can write into or delete from it. */
function contents(graph: SceneGraph): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of ids) {
    const node = graph.getNode(id);
    out.set(id, node ? JSON.stringify([node.type, node.name, node.components]) : 'absent');
  }
  return out;
}

describe('workspace update parts', () => {
  it.prop(
    [
      fc.array(fc.array(op, { minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 3 }),
      fc.integer({ min: 1, max: 40 }),
    ],
    { numRuns: 60 },
  )(
    'never shows a node neither as it was nor as the update makes it, and ends where a whole apply ends',
    async (transactions, minStructs) => {
      const base = await WorkspaceTesting.open({ workspaceId: 'parts-invariant-base' });
      const graph = base.getPages()[0]!.sceneGraph;
      graph.batchUpdate(() => {
        for (const [index, id] of EXISTING.entries()) {
          const node = createNode('frame', {
            transform: { x: index, y: 0, width: 10, height: 10 },
            fills: { fills: [fill(index / 10)] },
            strokes: { strokes: [stroke(index / 10)] },
          });
          node.id = id;
          graph.addNode(node, index > 0 && index % 2 === 0 ? EXISTING[index - 1] : null);
        }
      });
      const seed = Y.encodeStateAsUpdate(base.ydoc);
      const writer = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-invariant-writer' }, seed);
      const whole = await WorkspaceTesting.openFromUpdate({ workspaceId: 'parts-invariant-whole' }, seed);
      try {
        const before = Y.encodeStateVector(writer.ydoc);
        const writerGraph = writer.getPages()[0]!.sceneGraph;
        for (const steps of transactions)
          writer.ydoc.transact(() => {
            for (const step of steps) run(writerGraph, step);
          });
        const update = Y.encodeStateAsUpdate(writer.ydoc, before);
        Y.applyUpdate(whole.ydoc, update);
        const wholeGraph = whole.getPages()[0]!.sceneGraph;

        const start = contents(graph);
        const end = contents(wholeGraph);
        const parts = createWorkspaceUpdateParts(base.ydoc, update);
        for (let part = parts.next(minStructs); part; part = parts.next(minStructs)) {
          if (!part.apply) continue;
          part.apply();
          for (const [id, now] of contents(graph))
            expect([start.get(id), end.get(id)], id).toContain(now);
        }
        expect(contents(graph)).toEqual(end);
        const parents = (scene: SceneGraph) =>
          [...scene.getAllNodes()].map(([id, node]) => `${id}<${node.parentId}`).sort();
        expect(parents(graph)).toEqual(parents(wholeGraph));
        expect(Y.encodeStateAsUpdate(base.ydoc)).toEqual(Y.encodeStateAsUpdate(whole.ydoc));
      } finally {
        for (const doc of [base, writer, whole]) await doc.destroy();
      }
    },
    120_000,
  );
});
