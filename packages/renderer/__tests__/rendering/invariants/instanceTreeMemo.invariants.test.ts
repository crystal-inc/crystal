import { afterEach, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import type { BaseNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  createInstanceTreeWorkBudget,
  InstanceTreeMemo,
  LocalScene,
  resolveInstanceTreeResult,
  sceneTargetKey,
  type ComponentIndexReader,
  type OwnedLocalScene,
  type ResolveInstanceTreeInput,
  type ResolveInstanceTreeResult,
  type SceneGraph,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { projectedComponentIndex } from '../../../src/rendering/helpers/projectedComponentIndex';
import { settledSceneGraph } from '../../../src/systems/SpatialIndexSystem';
import {
  applySourceOp,
  openProbeDoc,
  SOURCE_DESIGN,
  type SourceOp,
} from '../../render-core/engine/invariants/_componentSourceEngines';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

type Op =
  | SourceOp
  | {
      readonly kind: 'switch';
      readonly instance: number;
      readonly variant: number;
    }
  | {
      readonly kind: 'gap';
      readonly instance: number;
      readonly gap: number | null;
    }
  | {
      readonly kind: 'hide-leaf';
      readonly instance: number;
      readonly hidden: boolean;
    }
  | {
      readonly kind: 'reparent';
      readonly instance: number;
      readonly toRoot: boolean;
    }
  | { readonly kind: 'rename-column'; readonly name: string }
  | {
      readonly kind: 'preview';
      readonly leaf: number;
      readonly width: number | null;
    }
  | {
      readonly kind: 'settle';
      readonly variant: number;
      readonly height: number | null;
    };

const sourceOp: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('move' as const),
    variant: fc.integer({ min: 0, max: 1 }),
    to: fc.integer({ min: 0, max: 2 }),
  }),
  fc.record({
    kind: fc.constant('resize' as const),
    variant: fc.integer({ min: 0, max: 1 }),
    width: fc.integer({ min: 4, max: 120 }),
  }),
  fc.record({
    kind: fc.constant('drag' as const),
    variant: fc.integer({ min: 0, max: 1 }),
    dx: fc.integer({ min: -300, max: 300 }),
    dy: fc.integer({ min: -100, max: 100 }),
  }),
  fc.record({
    kind: fc.constant('library' as const),
    width: fc.integer({ min: 4, max: 120 }),
  }),
  fc.constant({ kind: 'undo' as const }),
  fc.constant({ kind: 'redo' as const }),
);

const op: fc.Arbitrary<Op> = fc.oneof(
  sourceOp,
  fc.record({
    kind: fc.constant('switch' as const),
    instance: fc.integer({ min: 0, max: 3 }),
    variant: fc.integer({ min: 0, max: 1 }),
  }),
  fc.record({
    kind: fc.constant('gap' as const),
    instance: fc.integer({ min: 0, max: 3 }),
    gap: fc.option(fc.integer({ min: 0, max: 40 })),
  }),
  fc.record({
    kind: fc.constant('hide-leaf' as const),
    instance: fc.integer({ min: 0, max: 3 }),
    hidden: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('reparent' as const),
    instance: fc.integer({ min: 0, max: 3 }),
    toRoot: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('rename-column' as const),
    name: fc.constantFrom('Column', 'List', 'Stack'),
  }),
  fc.record({
    kind: fc.constant('preview' as const),
    leaf: fc.integer({ min: 0, max: 1 }),
    width: fc.option(fc.integer({ min: 4, max: 90 })),
  }),
  fc.record({
    kind: fc.constant('settle' as const),
    variant: fc.integer({ min: 0, max: 1 }),
    height: fc.option(fc.integer({ min: 10, max: 80 })),
  }),
);

/** The instances an op addresses: two of each set. */
const INSTANCES = [
  ...SOURCE_DESIGN.family.instanceIds,
  ...SOURCE_DESIGN.free.instanceIds,
];
const FAMILIES = [
  SOURCE_DESIGN.family,
  SOURCE_DESIGN.family,
  SOURCE_DESIGN.free,
  SOURCE_DESIGN.free,
];

interface Overlay {
  readonly local: LocalScene;
  readonly preview: OwnedLocalScene;
  readonly settled: OwnedLocalScene;
}

async function applyOp(
  side: { doc: WorkspaceDoc; pageId: string; otherPageId: string },
  overlay: Overlay,
  next: Op,
): Promise<void> {
  const graph = side.doc.getPage(side.pageId)!.sceneGraph as SceneGraph;
  const write = (fn: () => void) => side.doc.atomic('Edit', fn);
  switch (next.kind) {
    case 'switch': {
      const id = INSTANCES[next.instance]!;
      const family = FAMILIES[next.instance]!;
      if (!graph.getNode(id)) return;
      await write(() =>
        graph.updateComponent(id, 'instance', {
          componentSetId: family.setId,
          variantId: family.variantIds[next.variant]!,
        }),
      );
      return;
    }
    case 'gap': {
      const id = INSTANCES[next.instance]!;
      if (!graph.getNode(id)) return;
      await write(() =>
        graph.updateComponent(id, 'instanceOverrides', {
          properties:
            next.gap === null
              ? []
              : [
                  {
                    layerPath: [],
                    property: {
                      kind: 'component-field',
                      component: 'children',
                      path: ['flexLayout', 'distribution', 'gap'],
                    },
                    value: { kind: 'value', value: next.gap },
                  },
                ],
        } as never),
      );
      return;
    }
    case 'hide-leaf': {
      const id = INSTANCES[next.instance]!;
      const family = FAMILIES[next.instance]!;
      if (!graph.getNode(id)) return;
      await write(() =>
        graph.updateComponent(id, 'instanceOverrides', {
          properties: family.leafIds.map((leaf) => ({
            layerPath: [componentLayerId(leaf)],
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['visible'],
            },
            value: { kind: 'value', value: !next.hidden },
          })),
        } as never),
      );
      return;
    }
    case 'reparent': {
      const id = INSTANCES[next.instance]!;
      const node = graph.getNode(id);
      if (!node) return;
      const target = next.toRoot ? null : SOURCE_DESIGN.columnId;
      if (!graph.getNode(SOURCE_DESIGN.columnId) && target !== null) return;
      await write(() => graph.moveNode(id, target));
      return;
    }
    case 'rename-column': {
      if (!graph.getNode(SOURCE_DESIGN.columnId)) return;
      await write(() =>
        graph.updateNode(SOURCE_DESIGN.columnId, { name: next.name }),
      );
      return;
    }
    case 'preview': {
      const leaf = SOURCE_DESIGN.family.leafIds[next.leaf]!;
      const node = graph.getNode(leaf);
      if (next.width === null || !node) overlay.preview.releaseOverride(leaf);
      else
        overlay.preview.replaceOverride(leaf, {
          transform: { ...node.components.transform, width: next.width },
        });
      return;
    }
    case 'settle': {
      const variant = SOURCE_DESIGN.family.variantIds[next.variant]!;
      const node = graph.getNode(variant);
      if (next.height === null || !node)
        overlay.settled.releaseOverride(variant);
      else
        overlay.settled.replaceOverride(variant, {
          transform: { ...node.components.transform, height: next.height },
        });
      return;
    }
    default:
      await applySourceOp(side, next);
  }
}

type Projector = NonNullable<ResolveInstanceTreeInput['projectLayoutNode']>;

/** A deterministic intrinsic-size projection: every rect a pixel taller. */
const tallerRects: Projector = (node) =>
  node.type === 'rect'
    ? {
        ...node,
        components: {
          ...node.components,
          transform: {
            ...node.components.transform,
            height: node.components.transform.height + 1,
          },
        },
      }
    : node;

const targetKey = (target: SceneTarget | null) =>
  target === null ? null : sceneTargetKey(target);

/** Everything a consumer can read off a resolution. */
function describe(result: ResolveInstanceTreeResult): unknown {
  if (result.status !== 'resolved') return result.status;
  const { root, layers } = result.tree;
  return {
    root: {
      target: targetKey(root.target),
      parent: targetKey(root.parentTarget),
      node: root.node,
      sourceNode: root.sourceNode,
      rootInstance: root.rootInstance,
      activeVariant: root.activeVariant,
      worldAffine: root.worldAffine,
    },
    layers: layers.map((layer) => ({
      target: targetKey(layer.target),
      parent: targetKey(layer.parentTarget),
      node: layer.node,
      sourceNode: layer.sourceNode,
      activeVariant: layer.activeVariant,
      layerPath: layer.layerPath,
      worldAffine: layer.worldAffine,
      clipChain: layer.clipChain,
      componentSourcePageId: layer.componentSourcePageId,
      directOverrides: layer.directOverrides,
      occurrenceKey: layer.occurrenceKey,
      occurrenceParentKey: layer.occurrenceParentKey,
    })),
    hierarchy: layers.map((layer) =>
      result.tree.hierarchy
        .childrenOf(layer)
        .map((child) => targetKey(child.target)),
    ),
  };
}

/**
 * A remembered resolution is the resolution: through every reader view a
 * canvas holds (canonical, the full effective overlay, the settled one, with
 * and without a projected component index and a layout projection), a shared
 * memo answers exactly what a fresh walk answers, work budget included, across
 * random source edits, variant switches, overrides, reparents and overlays.
 */
it.prop(
  [
    fc.array(op, { minLength: 1, maxLength: 12 }),
    fc.option(fc.integer({ min: 1, max: 400 })),
  ],
  { numRuns: 40 },
)(
  'a shared instance resolution equals a fresh one in every view',
  async (ops, limit) => {
    const side = await openProbeDoc();
    docs.push(side.doc);
    await applySourceOp(side, { kind: 'paste' });
    const graph = () => side.doc.getPage(side.pageId)!.sceneGraph as SceneGraph;
    const local = new LocalScene(graph());
    const overlay: Overlay = {
      local,
      preview: local.forOwner(Symbol('preview')),
      settled: local.forOwner(Symbol('derived'), {
        role: 'derived-background',
      }),
    };
    const memo = new InstanceTreeMemo();
    let hits = 0;
    const check = () => {
      const canonical = graph();
      const components = side.doc.componentIndex;
      const views: [SceneGraphLike, ComponentIndexReader][] = [];
      for (const view of [
        canonical,
        effectiveSceneGraph(canonical, local),
        settledSceneGraph(canonical, local),
      ]) {
        views.push([view, components]);
        views.push([
          view,
          projectedComponentIndex(side.pageId, view, components),
        ]);
      }
      const instances = [...canonical.getAllNodes().values()]
        .filter((node: BaseNode) => node.components.instance !== undefined)
        .map((node) => node.id);
      for (const [view, reader] of views) {
        for (const projectLayoutNode of [undefined, tallerRects]) {
          // A copy may be shown with the layers of one resolved before it.
          memo.whileStill(() => {
            for (const instanceId of instances) {
              const fresh =
                limit === null
                  ? undefined
                  : createInstanceTreeWorkBudget(limit);
              const shared =
                limit === null
                  ? undefined
                  : createInstanceTreeWorkBudget(limit);
              const input = {
                pageId: side.pageId,
                graph: view,
                components: reader,
                instanceId,
                projectLayoutNode,
              };
              const expected = resolveInstanceTreeResult({
                ...input,
                workBudget: fresh,
              });
              const actual = resolveInstanceTreeResult({
                ...input,
                workBudget: shared,
                memo: memo.pass(),
              });
              if (
                actual ===
                resolveInstanceTreeResult({ ...input, memo: memo.pass() })
              )
                hits += 1;
              expect(describe(actual)).toEqual(describe(expected));
              expect(shared?.remaining).toBe(fresh?.remaining);
            }
          });
        }
      }
    };
    check();
    for (const next of ops) {
      await applyOp(side, overlay, next);
      check();
    }
    // Unchanged reads are answered from the memo: the property is not vacuous.
    if (limit === null) expect(hits).toBeGreaterThan(0);
    memo.dispose();
    // Forty documents with real resolutions take several seconds on a loaded machine.
  },
  30_000,
);
