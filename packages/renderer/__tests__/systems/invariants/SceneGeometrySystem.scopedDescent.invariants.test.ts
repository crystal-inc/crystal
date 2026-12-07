import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { SceneGraph } from '@repo/engine/scene';
import { installDevTrace } from '@repo/shared';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { allDirty, drain, fixture } from './_fixedFreeGeometryFixture';

/**
 * An incremental projection descends into a container's children only when the
 * container is invalidated, sits above an invalidation, or changes size. These
 * trees are written WITHOUT their layout (every frame keeps an arbitrary stored
 * box, as a document an agent or an import wrote does), so a narrowed scope
 * that read a stale stored box for a node it left alone would show here.
 */
type Sizing = 'fixed' | 'hug' | 'fill';
type ContainerSizing = 'fixed' | 'hug';
interface Spec {
  readonly direction: 'horizontal' | 'vertical';
  readonly sizing: readonly [ContainerSizing, ContainerSizing];
  readonly item: readonly [Sizing, Sizing];
  readonly gap: number;
  readonly padding: number;
  readonly width: number;
  readonly height: number;
  readonly children: readonly Spec[];
}

const sizing = fc.constantFrom<Sizing>('fixed', 'hug', 'fill');
const spec: fc.Memo<Spec> = fc.memo((depth) =>
  fc.record({
    direction: fc.constantFrom('horizontal', 'vertical'),
    sizing: fc.tuple(
      fc.constantFrom<ContainerSizing>('fixed', 'hug'),
      fc.constantFrom<ContainerSizing>('fixed', 'hug'),
    ),
    item: fc.tuple(sizing, sizing),
    gap: fc.integer({ min: 0, max: 24 }),
    padding: fc.integer({ min: 0, max: 16 }),
    width: fc.integer({ min: 10, max: 400 }),
    height: fc.integer({ min: 10, max: 300 }),
    children:
      depth <= 1
        ? fc.constant([])
        : fc.array(spec(depth - 1), { maxLength: 3 }),
  }),
);

function build(root: Spec): { bytes: Uint8Array; frames: string[] } {
  const doc = new Y.Doc();
  doc.clientID = 219;
  const graph = new SceneGraph(
    doc,
    doc.getMap<Y.Map<unknown>>('nodes'),
    Symbol('test'),
  );
  const frames: string[] = [];
  const add = (node: Spec, id: string, parentId: string | null) => {
    const leaf = node.children.length === 0;
    const created = createNode(leaf ? 'rect' : 'frame', {
      transform: { x: 3, y: 5, width: node.width, height: node.height },
      ...(leaf
        ? {}
        : {
            children: {
              clipContent: false,
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                direction: node.direction,
                sizing: {
                  horizontal: node.sizing[0],
                  vertical: node.sizing[1],
                },
                distribution: { mode: 'packed', gap: node.gap },
                padding: {
                  top: node.padding,
                  right: node.padding,
                  bottom: node.padding,
                  left: node.padding,
                },
              },
            },
          }),
      ...(parentId !== null
        ? {
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: node.item[0], vertical: node.item[1] },
            },
          }
        : {}),
    });
    created.id = id;
    graph.addNode(created, parentId);
    if (!leaf) frames.push(id);
    node.children.forEach((child, index) => add(child, `${id}.${index}`, id));
  };
  add(root, 'r', null);
  const bytes = Y.encodeStateAsUpdate(doc);
  graph.destroy();
  doc.destroy();
  return { bytes, frames };
}

function boxes(owner: ReturnType<typeof fixture>) {
  return [...effectiveSceneGraph(owner.graph, owner.local).getAllNodes()]
    .map(([id, node]) => {
      const { x, y, width, height } = node.components.transform;
      return [id, x, y, width, height] as const;
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

describe('scoped descent of an incremental geometry projection', () => {
  it('settles exactly as a whole-scene projection after an edit', () => {
    fc.assert(
      fc.property(
        spec(4),
        fc.nat(),
        fc.constantFrom('gap', 'padding', 'width'),
        fc.integer({ min: 0, max: 40 }),
        (root, pick, edit, value) => {
          const { bytes, frames } = build(root);
          fc.pre(frames.length > 0);
          const target = frames[pick % frames.length]!;
          const incremental = fixture(bytes);
          const reference = fixture(bytes);
          try {
            for (const owner of [incremental, reference]) {
              const flex =
                owner.graph.getNode(target)!.components.children!.flexLayout!;
              if (edit === 'width')
                owner.graph.updateComponent(target, 'transform', {
                  width: 40 + value * 7,
                });
              else
                owner.graph.updateComponent(target, 'children', {
                  clipContent: false,
                  flexLayout:
                    edit === 'gap'
                      ? {
                          ...flex,
                          distribution: { mode: 'packed', gap: value },
                        }
                      : {
                          ...flex,
                          padding: {
                            top: value,
                            right: value,
                            bottom: value,
                            left: value,
                          },
                        },
                });
            }
            incremental.system.update(drain(incremental.graph));
            drain(reference.graph);
            reference.system.update(allDirty());
            expect(boxes(incremental)).toEqual(boxes(reference));
          } finally {
            incremental.close();
            reference.close();
          }
        },
      ),
      { seed: 20261106, numRuns: 150 },
    );
  });

  it('leaves the subtree of a container that only moved alone', () => {
    // A column of ten fixed cards, each holding a row of ten fixed chips.
    const card = (): Spec => ({
      direction: 'horizontal',
      sizing: ['fixed', 'fixed'],
      item: ['fixed', 'fixed'],
      gap: 4,
      padding: 4,
      width: 300,
      height: 40,
      children: Array.from({ length: 10 }, () => ({
        direction: 'horizontal' as const,
        sizing: ['fixed', 'fixed'] as const,
        item: ['fixed', 'fixed'] as const,
        gap: 0,
        padding: 0,
        width: 20,
        height: 20,
        children: [],
      })),
    });
    const { bytes } = build({
      direction: 'vertical',
      sizing: ['fixed', 'hug'],
      item: ['fixed', 'fixed'],
      gap: 8,
      padding: 8,
      width: 400,
      height: 100,
      children: Array.from({ length: 10 }, card),
    });
    const owner = fixture(bytes);
    const trace = installDevTrace();
    const scopes: number[] = [];
    const stop = trace.subscribe((entry) => {
      if (entry.event === 'scene-geometry.converged')
        scopes.push((entry.details as { nodes: number }).nodes);
    });
    try {
      const flex = owner.graph.getNode('r')!.components.children!.flexLayout!;
      owner.graph.updateComponent('r', 'children', {
        clipContent: false,
        flexLayout: { ...flex, distribution: { mode: 'packed', gap: 12 } },
      });
      owner.system.update(drain(owner.graph));
      // The column and its ten cards move; none of the hundred chips does.
      expect(scopes).toEqual([11]);
      expect(
        effectiveSceneGraph(owner.graph, owner.local).getNode('r.1')!.components
          .transform.y,
      ).toBe(8 + 40 + 12);
    } finally {
      stop();
      trace.dispose();
      owner.close();
    }
  });

  it('places a sibling it leaves alone without laying it out again', () => {
    // Cards that hug their chips: their stored boxes are not their layout.
    const card = (): Spec => ({
      direction: 'horizontal',
      sizing: ['hug', 'hug'],
      item: ['fixed', 'fixed'],
      gap: 4,
      padding: 4,
      width: 7,
      height: 9,
      children: Array.from({ length: 10 }, () => ({
        direction: 'horizontal' as const,
        sizing: ['fixed', 'fixed'] as const,
        item: ['fixed', 'fixed'] as const,
        gap: 0,
        padding: 0,
        width: 20,
        height: 20,
        children: [],
      })),
    });
    const { bytes } = build({
      direction: 'vertical',
      sizing: ['fixed', 'hug'],
      item: ['fixed', 'fixed'],
      gap: 8,
      padding: 8,
      width: 400,
      height: 100,
      children: Array.from({ length: 10 }, card),
    });
    const owner = fixture(bytes);
    const reference = fixture(bytes);
    const trace = installDevTrace();
    const resolved: number[] = [];
    try {
      owner.system.update(allDirty());
      reference.system.update(allDirty());
      const stop = trace.subscribe((entry) => {
        if (entry.event === 'scene-geometry.converged')
          resolved.push((entry.details as { resolved: number }).resolved);
      });
      for (const target of [owner, reference]) {
        const flex =
          target.graph.getNode('r')!.components.children!.flexLayout!;
        target.graph.updateComponent('r', 'children', {
          clipContent: false,
          flexLayout: { ...flex, distribution: { mode: 'packed', gap: 12 } },
        });
      }
      owner.system.update(drain(owner.graph));
      stop();
      drain(reference.graph);
      reference.system.update(allDirty());
      // Only the column is laid out again; each card keeps its own layout.
      expect(resolved).toEqual([1]);
      expect(boxes(owner)).toEqual(boxes(reference));
    } finally {
      trace.dispose();
      owner.close();
      reference.close();
    }
  });
});
