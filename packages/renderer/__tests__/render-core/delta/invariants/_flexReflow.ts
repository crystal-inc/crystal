/** Scenes, edits and the bulk-equivalence check for `flexReflow.invariants.test.ts`. */
import { expect } from 'vitest';
import { fc } from '@fast-check/vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexAlignment,
  type FlexDistribution,
  type FlexLayout,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import {
  LocalScene,
  type OwnedLocalScene,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../../src/render-core/delta/DeltaSerializerV2';
import { materializeSceneGeometry } from '../../../../src/systems/SceneGeometryProjection';
import { applyDeltaV2ToPool, DecodedPoolV2 } from '../_deltaDecodeV2';
import { canonicalDump } from '../_poolDump';

type Sizing = 'fixed' | 'hug' | 'fill';
type Leaf = 'rect' | 'text';
interface ItemSpec {
  readonly item: Sizing;
  readonly absolute: boolean;
  readonly hidden: boolean;
  readonly width: number;
}
export interface FrameSpec extends ItemSpec {
  readonly kind: 'frame';
  readonly direction: 'horizontal' | 'vertical';
  readonly hug: boolean;
  readonly alignH: FlexAlignment;
  readonly alignV: FlexAlignment;
  readonly distribution: FlexDistribution;
  readonly gap: number;
  readonly padding: number;
  readonly wrap: boolean;
  readonly children: readonly TreeSpec[];
}
export interface LeafSpec extends ItemSpec {
  readonly kind: Leaf;
}
export type TreeSpec = FrameSpec | LeafSpec;

const size = fc.integer({ min: 10, max: 200 });
const alignment = fc.constantFrom<FlexAlignment>('start', 'center', 'end');
const distribution = fc.constantFrom<FlexDistribution>(
  'packed',
  'between',
  'around',
  'evenly',
);
const item = {
  // Fill is what a reallocation travels through: weight it.
  item: fc.constantFrom<Sizing>('fixed', 'hug', 'fill', 'fill'),
  absolute: fc.integer({ min: 0, max: 9 }).map((n) => n < 2),
  hidden: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
  width: size,
};
const leaf = fc.record({
  kind: fc.constantFrom<Leaf>('rect', 'text'),
  ...item,
});
const frame = (children: fc.Arbitrary<TreeSpec[]>) =>
  fc.record({
    kind: fc.constant('frame' as const),
    ...item,
    direction: fc.constantFrom('horizontal' as const, 'vertical' as const),
    hug: fc.boolean(),
    alignH: alignment,
    alignV: alignment,
    distribution,
    gap: fc.integer({ min: 0, max: 12 }),
    padding: fc.integer({ min: 0, max: 12 }),
    wrap: fc.integer({ min: 0, max: 4 }).map((n) => n === 0),
    children,
  });
export const tree = fc.letrec<{ node: TreeSpec }>((tie) => ({
  node: fc.oneof(
    { maxDepth: 5, depthSize: 'medium', withCrossShrink: true },
    { arbitrary: leaf, weight: 1 },
    { arbitrary: frame(fc.array(tie('node'), { maxLength: 3 })), weight: 3 },
  ),
})).node;

export type Edit =
  | { kind: 'resize'; pick: number; width: number; height: number }
  | { kind: 'shift'; pick: number; dx: number; dy: number }
  | { kind: 'config'; pick: number; patch: Partial<FlexLayout> }
  | { kind: 'item'; pick: number; sizing: Sizing; absolute: boolean }
  | { kind: 'visible'; pick: number }
  | { kind: 'remove'; pick: number }
  | { kind: 'reparent'; pick: number; under: number }
  | { kind: 'reorder'; pick: number; index: number }
  | { kind: 'preview-resize'; pick: number; width: number }
  | { kind: 'preview-reparent'; pick: number; under: number }
  | { kind: 'preview-reorder'; pick: number; index: number }
  | { kind: 'ghost'; under: number; width: number }
  | { kind: 'release' }
  | { kind: 'rebulk' };

const pick = fc.nat();
const configPatch: fc.Arbitrary<Partial<FlexLayout>> = fc.oneof(
  fc
    .constantFrom('horizontal' as const, 'vertical' as const)
    .map((direction) => ({ direction })),
  fc
    .tuple(alignment, alignment)
    .map(([horizontal, vertical]) => ({ alignment: { horizontal, vertical } })),
  fc
    .tuple(distribution, fc.integer({ min: 0, max: 20 }))
    .map(([mode, gap]) => ({ distribution: { mode, gap } })),
  fc.integer({ min: 0, max: 20 }).map((p) => ({
    padding: { top: p, right: p + 1, bottom: p, left: p + 2 },
  })),
  fc.boolean().map((wrap) => ({ wrap })),
  fc.constantFrom('fixed' as const, 'hug' as const).map((sizing) => ({
    sizing: { horizontal: sizing, vertical: sizing },
  })),
);
export const edit: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant('resize' as const),
    pick,
    width: size,
    height: size,
  }),
  fc.record({
    kind: fc.constant('shift' as const),
    pick,
    dx: fc.integer({ min: -40, max: 40 }),
    dy: fc.integer({ min: -40, max: 40 }),
  }),
  fc.record({ kind: fc.constant('config' as const), pick, patch: configPatch }),
  fc.record({
    kind: fc.constant('item' as const),
    pick,
    sizing: fc.constantFrom<Sizing>('fixed', 'hug', 'fill'),
    absolute: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('visible' as const), pick }),
  fc.record({ kind: fc.constant('remove' as const), pick }),
  fc.record({ kind: fc.constant('reparent' as const), pick, under: pick }),
  fc.record({
    kind: fc.constant('reorder' as const),
    pick,
    index: fc.nat({ max: 3 }),
  }),
  fc.record({
    kind: fc.constant('preview-resize' as const),
    pick,
    width: size,
  }),
  fc.record({
    kind: fc.constant('preview-reparent' as const),
    pick,
    under: pick,
  }),
  fc.record({
    kind: fc.constant('preview-reorder' as const),
    pick,
    index: fc.nat({ max: 3 }),
  }),
  fc.record({ kind: fc.constant('ghost' as const), under: pick, width: size }),
  fc.constant({ kind: 'release' as const }),
  fc.constant({ kind: 'rebulk' as const }),
);

function itemLayout(sizing: Sizing, absolute: boolean) {
  return {
    layoutChild: {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: sizing, vertical: sizing },
      participation: absolute ? ('absolute' as const) : ('flow' as const),
      // Without a basis, a wrapped Fill item's line follows the width an
      // earlier solve left it (a documented property of the layout), so a
      // bulk and a history of incrementals may break lines differently.
      ...(sizing === 'fill' ? { wrapBasis: 30 } : {}),
    },
  };
}

function build(graph: SceneGraph, root: TreeSpec): void {
  let next = 0;
  const add = (spec: TreeSpec, parentId: string | null) => {
    const id = `n${next++}`;
    const sizing =
      spec.item === 'hug' && spec.kind !== 'frame' ? 'fixed' : spec.item;
    const common = {
      transform: { width: spec.width, height: spec.kind === 'frame' ? 60 : 20 },
      appearance: { visible: !spec.hidden },
      ...(parentId === null ? {} : itemLayout(sizing, spec.absolute)),
    };
    if (spec.kind !== 'frame') {
      graph.addNode({ ...createTestNode(spec.kind, common), id }, parentId);
      return;
    }
    const containerSizing = spec.hug ? 'hug' : 'fixed';
    graph.addNode(
      {
        ...createTestNode('frame', {
          ...common,
          children: {
            clipContent: false,
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              direction: spec.direction,
              sizing: {
                horizontal: containerSizing,
                vertical: containerSizing,
              },
              alignment: { horizontal: spec.alignH, vertical: spec.alignV },
              padding: {
                top: spec.padding,
                right: spec.padding,
                bottom: spec.padding,
                left: spec.padding,
              },
              distribution: { mode: spec.distribution, gap: spec.gap },
              wrap: spec.wrap,
            },
          },
        }),
        id,
      },
      parentId,
    );
    for (const child of spec.children) add(child, id);
  };
  add(root, null);
}

function hasAncestor(
  parentOf: (id: string) => string | null | undefined,
  id: string,
  ancestor: string,
): boolean {
  for (let current: string | null | undefined = id; current;) {
    if (current === ancestor) return true;
    current = parentOf(current);
  }
  return false;
}

export class Scenario {
  readonly graph = createStandaloneSceneGraph();
  readonly localScene = new LocalScene(this.graph);
  owner: OwnedLocalScene = this.localScene.forOwner(Symbol('preview'));
  readonly serializer = new DeltaSerializerV2(this.graph, this.localScene);
  pool = new DecodedPoolV2();
  private ghosts = 0;

  constructor(root: TreeSpec) {
    build(this.graph, root);
    materializeSceneGeometry(this.graph, [...this.graph.getAllNodes().keys()]);
    this.rebulk();
  }

  rebulk(): void {
    this.pool = new DecodedPoolV2();
    applyDeltaV2ToPool(this.pool, this.serializer.serializeBulk());
  }

  private ids(): string[] {
    return [...this.localScene.getEffectiveNodeMap().keys()].sort();
  }

  private nodeAt(index: number): BaseNode | undefined {
    const ids = [...this.graph.getAllNodes().keys()].sort();
    const id = ids[index % Math.max(ids.length, 1)];
    return id === undefined ? undefined : this.graph.getNode(id);
  }

  private frameAt(index: number): BaseNode | undefined {
    const frames = this.ids()
      .map((id) => this.localScene.getEffectiveNode(id)!)
      .filter((node) => node.components.children?.flexLayout !== undefined);
    return frames[index % Math.max(frames.length, 1)];
  }

  apply(edit: Edit): void {
    const { graph, localScene } = this;
    switch (edit.kind) {
      case 'rebulk':
        this.rebulk();
        return;
      case 'release':
        this.owner.clear();
        this.owner = localScene.forOwner(Symbol('preview'));
        break;
      case 'ghost': {
        const parent = this.frameAt(edit.under);
        if (!parent) return;
        this.owner.addGhost(
          {
            ...createTestNode('rect', {
              transform: { width: edit.width, height: 20 },
              ...itemLayout('fixed', false),
            }),
            id: `ghost-${this.ghosts++}`,
          },
          parent.id,
        );
        break;
      }
      case 'preview-resize': {
        const node = this.nodeAt(edit.pick);
        if (!node) return;
        this.owner.overrideNode(node.id, { transform: { width: edit.width } });
        break;
      }
      case 'preview-reparent': {
        const node = this.nodeAt(edit.pick);
        const parent = this.frameAt(edit.under);
        if (
          !node ||
          !parent ||
          hasAncestor(
            (id) => localScene.getEffectiveParentId(id),
            parent.id,
            node.id,
          )
        )
          return;
        this.owner.reparent(node.id, parent.id);
        break;
      }
      case 'preview-reorder': {
        const node = this.nodeAt(edit.pick);
        if (!node || localScene.getEffectiveNode(node.id) === undefined) return;
        const siblings = localScene
          .getEffectiveChildEntries(localScene.getEffectiveParentId(node.id)!)
          .map((entry) => entry.node.id)
          .filter((id) => id !== node.id);
        siblings.splice(edit.index, 0, node.id);
        // As a drag does: every child of the list gets a place, moved or not.
        siblings.forEach((id, place) => {
          if (graph.getNode(id)) this.owner.reorder(id, `a${place}`);
        });
        break;
      }
      default: {
        const node = this.nodeAt(edit.pick);
        if (!node) return;
        const id = node.id;
        switch (edit.kind) {
          case 'resize':
            graph.updateComponent(id, 'transform', {
              width: edit.width,
              height: edit.height,
            });
            break;
          case 'shift': {
            const { x, y } = node.components.transform;
            graph.updateComponent(id, 'transform', {
              x: x + edit.dx,
              y: y + edit.dy,
            });
            break;
          }
          case 'config': {
            const layout = node.components.children?.flexLayout;
            if (!layout) return;
            graph.updateComponent(id, 'children', {
              ...node.components.children!,
              flexLayout: { ...layout, ...edit.patch },
            });
            break;
          }
          case 'item':
            if (node.parentId === null) return;
            graph.updateComponent(
              id,
              'layoutChild',
              itemLayout(edit.sizing, edit.absolute).layoutChild,
            );
            break;
          case 'visible':
            graph.updateComponent(id, 'appearance', {
              visible: !node.components.appearance.visible,
            });
            break;
          case 'remove': {
            if (node.parentId === null) return;
            // A preview claim under a removed node is an orphan LocalScene
            // keeps (it never releases one): outside this property.
            const removed = new Set([
              id,
              ...graph.getDescendants(id).map((child) => child.id),
            ]);
            for (const claimed of [
              ...localScene.reparentedIds(),
              ...localScene.ghostIds(),
            ]) {
              const parentId = localScene.getEffectiveParentId(claimed);
              if (parentId != null && removed.has(parentId)) return;
            }
            graph.removeNode(id);
            break;
          }
          case 'reorder': {
            const siblings = graph.getChildIds(node.parentId);
            graph.moveNode(
              id,
              node.parentId,
              Math.min(edit.index, siblings.length - 1),
            );
            break;
          }
          case 'reparent': {
            const parent = this.frameAt(edit.under);
            if (
              !parent ||
              !graph.getNode(parent.id) ||
              hasAncestor((n) => graph.getNode(n)?.parentId, parent.id, id) ||
              // A preview claim must not close a cycle either.
              hasAncestor(
                (n) => localScene.getEffectiveParentId(n),
                parent.id,
                id,
              )
            )
              return;
            graph.moveNode(id, parent.id);
            break;
          }
        }
      }
    }
    applyDeltaV2ToPool(this.pool, this.serializer.serializeIncremental());
  }

  private mirror(serializer: DeltaSerializerV2, pool: DecodedPoolV2): unknown {
    return canonicalDump(pool, serializer, {
      getAllNodes: () => this.localScene.getEffectiveNodeMap(),
    });
  }

  expectBulkEquivalent(): void {
    const fresh = new DeltaSerializerV2(this.graph, this.localScene);
    const expected = new DecodedPoolV2();
    try {
      applyDeltaV2ToPool(expected, fresh.serializeBulk());
      expect(this.mirror(this.serializer, this.pool)).toEqual(
        this.mirror(fresh, expected),
      );
    } finally {
      fresh.dispose();
    }
  }

  dispose(): void {
    this.serializer.dispose();
    this.graph.destroy();
  }
}
