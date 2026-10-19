import fc from 'fast-check';
import { expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createNode } from '../../../src/nodes/factory';
import {
  componentFieldTarget,
  propertyTargetKey,
} from '../../../src/nodes/propertySchema/accessors';
import { componentLayerId } from '../../../src/scene/componentIdentity';
import { isComponentSetVariant } from '../../../src/scene/componentHelpers';
import type { SceneGraphLike } from '../../../src/scene/SceneGraphLike';
import type { BaseNode } from '../../../src/nodes/types';
import type { InstancePropertyOverride } from '../../../src/scene/componentIdentity';
import type { DuplicateForestRoot } from '../../../src/operations/duplicateNodes';

type StandaloneGraph = ReturnType<typeof createStandaloneSceneGraph>;

/** One ordinary (non-component) tree at the document root. */
interface OrdinaryTreePlan {
  readonly childCount: number;
  readonly grandchildCount: number;
}

/**
 * One component family. `swapsFamilyAt` names another family as its swap
 * default; `embedsFamilyAt` makes its deepest layer an instance of a family at a
 * STRICTLY LOWER index (so no embedding chain closes on itself).
 */
interface FamilyPlan {
  readonly variantCount: number;
  readonly layerCount: number;
  readonly swapsFamilyAt: number | null;
  readonly embedsFamilyAt: number | null;
}

/**
 * One root instance of the family at `familyAt`. `deepOverride` adds a
 * two-segment override — the only shape reaching `rewriteLayerPath`'s
 * unscoped-union fallback.
 */
interface InstancePlan {
  readonly familyAt: number;
  readonly overridesLayerAt: number | null;
  readonly swapsFamilyAt: number | null;
  readonly deepOverride: boolean;
}

export interface ForestScenePlan {
  readonly ordinary: readonly OrdinaryTreePlan[];
  readonly families: readonly FamilyPlan[];
  readonly instances: readonly InstancePlan[];
  /** Picks from the built scene's candidate roots; mapped modulo its length. */
  readonly selection: readonly number[];
}

export interface DuplicateForestScene {
  readonly graph: StandaloneGraph;
  readonly sourceIds: readonly string[];
}

const SWAP_DEF_ID = 'swap';
const TEXT_DEF_ID = 'text';

/**
 * Layer ids are deliberately SHARED across families — the collision the
 * per-family identity scope exists to keep apart.
 */
function layerIdAt(index: number) {
  return componentLayerId(`layer-${index}`);
}

const forestScenePlan: fc.Arbitrary<ForestScenePlan> = fc.record({
  ordinary: fc.array(
    fc.record({
      childCount: fc.integer({ min: 0, max: 2 }),
      grandchildCount: fc.integer({ min: 0, max: 2 }),
    }),
    { minLength: 0, maxLength: 3 },
  ),
  families: fc.array(
    fc.record({
      variantCount: fc.integer({ min: 1, max: 2 }),
      layerCount: fc.integer({ min: 0, max: 2 }),
      swapsFamilyAt: fc.option(fc.nat({ max: 2 }), { nil: null }),
      embedsFamilyAt: fc.option(fc.nat({ max: 1 }), { nil: null }),
    }),
    { minLength: 0, maxLength: 3 },
  ),
  instances: fc.array(
    fc.record({
      familyAt: fc.nat({ max: 2 }),
      overridesLayerAt: fc.option(fc.nat({ max: 1 }), { nil: null }),
      swapsFamilyAt: fc.option(fc.nat({ max: 2 }), { nil: null }),
      deepOverride: fc.boolean(),
    }),
    { minLength: 0, maxLength: 3 },
  ),
  selection: fc.array(fc.nat({ max: 64 }), { minLength: 1, maxLength: 5 }),
});

function addFrame(
  graph: StandaloneGraph,
  name: string,
  parentId: string | null,
) {
  const node = createNode('frame', {
    transform: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
  });
  node.name = name;
  graph.addNode(node, parentId);
  return graph.getNode(node.id)!;
}

/**
 * Materialize one plan into a live scene. Not folded into the arbitrary: a
 * printed counterexample `SceneGraph` (a self-referential Y.Doc) blows the
 * string limit.
 */
export function buildDuplicateForestScene(
  plan: ForestScenePlan,
): DuplicateForestScene {
  const graph = createStandaloneSceneGraph();
  const candidates: string[] = [];

  plan.ordinary.forEach((tree, treeIndex) => {
    const root = addFrame(graph, `Tree ${treeIndex}`, null);
    candidates.push(root.id);
    for (let child = 0; child < tree.childCount; child++) {
      const childNode = addFrame(graph, `Child ${treeIndex}.${child}`, root.id);
      candidates.push(childNode.id);
      for (let deep = 0; deep < tree.grandchildCount; deep++) {
        addFrame(graph, `Deep ${treeIndex}.${child}.${deep}`, childNode.id);
      }
    }
  });

  // Sets first, so a family may reference a family declared after it.
  const setIds = plan.families.map((_, familyIndex) => {
    const set = addFrame(graph, `Set ${familyIndex}`, null);
    graph.updateComponent(set.id, 'children', {});
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: '',
      variantAxes: [],
    });
    candidates.push(set.id);
    return set.id;
  });

  // Imperative so `embedsFamilyAt` can read variants of an earlier family.
  const variantIdsBySet: string[][] = [];
  plan.families.forEach((family, familyIndex) => {
    const setId = setIds[familyIndex]!;
    // Strictly lower, so an embedding chain can never close on itself.
    const embeddedAt =
      family.embedsFamilyAt !== null &&
      family.embedsFamilyAt < familyIndex &&
      family.layerCount > 0
        ? family.embedsFamilyAt
        : null;
    const variantIds: string[] = [];
    for (let variant = 0; variant < family.variantCount; variant++) {
      const variantNode = addFrame(
        graph,
        `Variant ${familyIndex}.${variant}`,
        setId,
      );
      graph.updateComponent(variantNode.id, 'componentVariant', {
        coordinates: {},
      });
      variantIds.push(variantNode.id);
      candidates.push(variantNode.id);
      let parentId = variantNode.id;
      for (let layer = 0; layer < family.layerCount; layer++) {
        const layerNode = addFrame(
          graph,
          `Layer ${familyIndex}.${variant}.${layer}`,
          parentId,
        );
        graph.updateComponent(layerNode.id, 'componentLayer', {
          id: layerIdAt(layer),
        });
        candidates.push(layerNode.id);
        parentId = layerNode.id;
      }
      // The DEEPEST layer renders another family, so a path through it has a
      // second segment addressed in a family this node cannot name.
      if (embeddedAt !== null) {
        graph.updateComponent(parentId, 'instance', {
          componentSetId: setIds[embeddedAt]!,
          variantId: variantIdsBySet[embeddedAt]![0]!,
        });
      }
    }
    graph.updateComponent(setId, 'componentSet', {
      defaultVariantId: variantIds[0]!,
      variantAxes: [],
    });
    const swapTarget =
      family.swapsFamilyAt === null ? undefined : setIds[family.swapsFamilyAt];
    // Only some families declare a swap def, so an instance may carry a
    // `swap` VALUE with no def behind it — which must be left alone.
    graph.updateComponent(setId, 'componentPropertyDefs', {
      definitions: [
        { id: TEXT_DEF_ID, name: 'Label', type: 'text', defaultValue: 'label' },
        ...(swapTarget === undefined
          ? []
          : [
              {
                id: SWAP_DEF_ID,
                name: 'Slot',
                type: 'instanceSwap' as const,
                defaultValue: swapTarget,
                preferredValues: [swapTarget],
              },
            ]),
      ],
    });
    variantIdsBySet.push(variantIds);
  });

  plan.instances.forEach((instance, instanceIndex) => {
    const setId = setIds[instance.familyAt];
    if (setId === undefined) return;
    const variantId = variantIdsBySet[instance.familyAt]![0]!;
    const node = addFrame(graph, `Instance ${instanceIndex}`, null);
    graph.updateComponent(node.id, 'instance', {
      componentSetId: setId,
      variantId,
    });
    const family = plan.families[instance.familyAt]!;
    const layerCount = family.layerCount;
    const overrides: InstancePropertyOverride[] = [];
    if (
      instance.overridesLayerAt !== null &&
      instance.overridesLayerAt < layerCount
    ) {
      overrides.push({
        layerPath: [layerIdAt(instance.overridesLayerAt)],
        property: componentFieldTarget('appearance', ['opacity']),
        value: { kind: 'value', value: 0.5 },
      });
    }
    // Through this family's embedding layer into the family it renders; needs
    // a layer on both sides.
    const embeddedAt =
      family.embedsFamilyAt !== null &&
      family.embedsFamilyAt < instance.familyAt &&
      layerCount > 0
        ? family.embedsFamilyAt
        : null;
    const embeddedLayerCount =
      embeddedAt === null ? 0 : (plan.families[embeddedAt]?.layerCount ?? 0);
    if (instance.deepOverride && embeddedLayerCount > 0) {
      overrides.push({
        layerPath: [layerIdAt(layerCount - 1), layerIdAt(0)],
        property: componentFieldTarget('appearance', ['opacity']),
        value: { kind: 'value', value: 0.25 },
      });
    }
    if (overrides.length > 0) {
      graph.updateComponent(node.id, 'instanceOverrides', {
        properties: overrides,
      });
    }
    const swapTarget =
      instance.swapsFamilyAt === null
        ? undefined
        : setIds[instance.swapsFamilyAt];
    if (swapTarget !== undefined) {
      // The TEXT value deliberately equals the swap value (a node id); only the
      // def's type distinguishes the two entries.
      graph.updateComponent(node.id, 'componentProperties', {
        values: { [TEXT_DEF_ID]: swapTarget, [SWAP_DEF_ID]: swapTarget },
      });
    }
    candidates.push(node.id);
  });

  const sourceIds = [
    ...new Set(
      plan.selection.map((pick) => candidates[pick % candidates.length]!),
    ),
  ].filter((id): id is string => id !== undefined);

  return { graph, sourceIds };
}

/**
 * A bounded valid scene plan whose selection is non-empty — a plan with no
 * candidate roots at all has nothing to duplicate and is filtered out.
 */
export function arbDuplicateForestScene(): fc.Arbitrary<ForestScenePlan> {
  return forestScenePlan.filter(
    (plan) =>
      plan.ordinary.length > 0 ||
      plan.families.length > 0 ||
      (plan.instances.length > 0 && plan.families.length > 0),
  );
}

/** Every parent link resolves, and no node is its own ancestor. */
export function assertHierarchyInvariants(graph: SceneGraphLike): void {
  for (const node of graph.getAllNodes().values()) {
    const seen = new Set<string>([node.id]);
    let parentId = node.parentId;
    while (parentId !== null) {
      expect(seen.has(parentId)).toBe(false);
      seen.add(parentId);
      const parent = graph.getNode(parentId);
      expect(parent).toBeDefined();
      parentId = parent!.parentId;
    }
  }
}

function subtreeOf(graph: SceneGraphLike, rootId: string): readonly BaseNode[] {
  const root = graph.getNode(rootId);
  return root === undefined ? [] : [root, ...graph.getDescendants(rootId)];
}

/**
 * Pair every structurally cloned node with its source by TREE SHAPE, independent
 * of the id maps the implementation builds.
 */
function pairSourcesWithCopies(
  graph: SceneGraphLike,
  roots: readonly DuplicateForestRoot[],
): ReadonlyMap<string, string> {
  const pairs = new Map<string, string>();
  for (const root of roots) {
    const source = graph.getNode(root.sourceId);
    if (source === undefined) continue;
    // A direct variant's RESULT is an instance, not a clone of the variant, so
    // it pairs with nothing and may never become a reference target.
    if (isComponentSetVariant(graph, source)) continue;
    const sources = subtreeOf(graph, root.sourceId);
    const copies = subtreeOf(graph, root.resultId);
    expect(copies.length).toBe(sources.length);
    for (let index = 0; index < sources.length; index++) {
      expect(copies[index]!.type).toBe(sources[index]!.type);
      pairs.set(sources[index]!.id, copies[index]!.id);
    }
  }
  return pairs;
}

function expectFollowsCopy(
  pairs: ReadonlyMap<string, string>,
  sourceReference: string,
  copyReference: string,
): void {
  expect(copyReference).toBe(pairs.get(sourceReference) ?? sourceReference);
}

/** The component-property types one ComponentSet declares, by def id. */
function declaredPropertyTypes(
  graph: SceneGraphLike,
  setId: string | undefined,
): ReadonlyMap<string, string> {
  const definitions =
    setId === undefined
      ? undefined
      : graph.getNode(setId)?.components.componentPropertyDefs?.definitions;
  return new Map(
    (definitions ?? []).map((definition) => [definition.id, definition.type]),
  );
}

/** A node carrying the logical layer `layerId` anywhere under `setId`. */
function layerNodeUnder(
  graph: SceneGraphLike,
  setId: string,
  layerId: string,
): BaseNode | undefined {
  return graph
    .getDescendants(setId)
    .find((node) => node.components.componentLayer?.id === layerId);
}

/**
 * Segment 0 is EXACT: it must name a layer that exists in the instance's own
 * family. Later segments go through a heuristic fallback (see
 * `DuplicateIdentityMaps.unscopedComponentLayerIds`), so only "not invented".
 */
function assertOverridePath(
  graph: SceneGraphLike,
  copiedLayerIds: ReadonlySet<string>,
  referencedSetId: string,
  copyPath: readonly string[],
  sourcePath: readonly string[],
): void {
  const [head, ...tail] = copyPath;
  if (head === undefined) return;
  expect(layerNodeUnder(graph, referencedSetId, head)).toBeDefined();
  tail.forEach((segment, at) => {
    if (segment === sourcePath[at + 1]) return;
    expect(copiedLayerIds.has(segment)).toBe(true);
  });
}

/** Every logical layer id carried by a node this duplicate produced. */
function layerIdsAmongCopies(
  graph: SceneGraphLike,
  pairs: ReadonlyMap<string, string>,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const copyId of pairs.values()) {
    const layer = graph.getNode(copyId)?.components.componentLayer;
    if (layer !== undefined) ids.add(layer.id);
  }
  return ids;
}

/**
 * Every typed component reference follows its target's copy when that target
 * was cloned in this forest, and is left alone otherwise; override paths are
 * checked by {@link assertOverridePath}.
 */
export function assertDuplicateReferencesResolve(
  graph: SceneGraphLike,
  roots: readonly DuplicateForestRoot[],
): void {
  const pairs = pairSourcesWithCopies(graph, roots);
  const copiedLayerIds = layerIdsAmongCopies(graph, pairs);

  for (const [sourceId, copyId] of pairs) {
    const source = graph.getNode(sourceId)!;
    const copy = graph.getNode(copyId)!;

    if (source.parentId !== null && copy.parentId !== null) {
      expectFollowsCopy(pairs, source.parentId, copy.parentId);
    }

    const sourceSet = source.components.componentSet;
    const copySet = copy.components.componentSet;
    if (sourceSet !== undefined && copySet !== undefined) {
      expectFollowsCopy(
        pairs,
        sourceSet.defaultVariantId,
        copySet.defaultVariantId,
      );
    }

    const sourceInstance = source.components.instance;
    const copyInstance = copy.components.instance;
    if (sourceInstance !== undefined && copyInstance !== undefined) {
      expectFollowsCopy(
        pairs,
        sourceInstance.componentSetId,
        copyInstance.componentSetId,
      );
      expectFollowsCopy(
        pairs,
        sourceInstance.variantId,
        copyInstance.variantId,
      );
    }

    const sourceDefs = source.components.componentPropertyDefs?.definitions;
    const copyDefs = copy.components.componentPropertyDefs?.definitions;
    if (sourceDefs !== undefined && copyDefs !== undefined) {
      expect(copyDefs).toHaveLength(sourceDefs.length);
      sourceDefs.forEach((definition, index) => {
        const copied = copyDefs[index]!;
        expect(copied.id).toBe(definition.id);
        if (
          definition.type === 'instanceSwap' &&
          typeof definition.defaultValue === 'string' &&
          typeof copied.defaultValue === 'string'
        ) {
          expectFollowsCopy(
            pairs,
            definition.defaultValue,
            copied.defaultValue,
          );
        }
        (definition.preferredValues ?? []).forEach((preferred, at) => {
          expectFollowsCopy(pairs, preferred, copied.preferredValues![at]!);
        });
      });
    }

    const sourceValues = source.components.componentProperties?.values;
    const copyValues = copy.components.componentProperties?.values;
    if (sourceValues !== undefined && copyValues !== undefined) {
      // Only the def's TYPE says whether a string is a reference or user text;
      // a value whose def is not knowably a swap (e.g. its set was not copied)
      // survives verbatim.
      const declaringSetId = sourceInstance?.componentSetId;
      const declared = declaredPropertyTypes(graph, declaringSetId);
      const typesAreKnown =
        declaringSetId !== undefined && pairs.has(declaringSetId);
      for (const [defId, value] of Object.entries(sourceValues)) {
        if (typeof value !== 'string') continue;
        const copied = copyValues[defId] as string;
        if (typesAreKnown && declared.get(defId) === 'instanceSwap') {
          expectFollowsCopy(pairs, value, copied);
        } else {
          expect(copied).toBe(value);
        }
      }
    }

    const copyOverrides = copy.components.instanceOverrides?.properties ?? [];
    const sourceOverrides = source.components.instanceOverrides?.properties;
    const referencedSetId = copyInstance?.componentSetId;
    if (referencedSetId !== undefined) {
      const isRootName = (override: InstancePropertyOverride) =>
        override.layerPath.length === 0 &&
        override.property.kind === 'node-field' &&
        override.property.field === 'name';
      const nameOverrides = copyOverrides.filter(isRootName);
      expect(nameOverrides).toHaveLength(1);
      expect(nameOverrides[0]!.value).toEqual({
        kind: 'value',
        value: copy.name,
      });

      const expected = (sourceOverrides ?? [])
        .filter((override) => !isRootName(override))
        .map((override) => {
          const [head] = override.layerPath;
          const heads = new Set<string>();
          if (head === undefined) return { override, heads };
          heads.add(head);
          expect(
            layerNodeUnder(graph, sourceInstance!.componentSetId, head),
          ).toBeDefined();
          for (const [sourceId, copyId] of pairs) {
            const layer = graph.getNode(sourceId);
            if (layer?.components.componentLayer?.id !== head) continue;
            if (
              !graph
                .getAncestors(sourceId)
                .some(
                  (ancestor) => ancestor.id === sourceInstance!.componentSetId,
                )
            )
              continue;
            const copiedLayer = graph.getNode(copyId);
            expect(copiedLayer?.components.componentLayer).toBeDefined();
            heads.add(copiedLayer!.components.componentLayer!.id);
          }
          return { override, heads };
        });
      const retained = copyOverrides.filter(
        (override) => !isRootName(override),
      );
      expect(retained).toHaveLength(expected.length);
      const matched = new Set<InstancePropertyOverride>();
      for (const override of retained) {
        const candidates = expected.filter(
          (candidate) =>
            propertyTargetKey(candidate.override.property) ===
              propertyTargetKey(override.property) &&
            candidate.override.layerPath.length === override.layerPath.length &&
            override.layerPath.every((segment, at) =>
              at === 0
                ? candidate.heads.has(segment)
                : segment === candidate.override.layerPath[at] ||
                  copiedLayerIds.has(segment),
            ),
        );
        expect(candidates).toHaveLength(1);
        const original = candidates[0]!.override;
        expect(matched.has(original)).toBe(false);
        matched.add(original);
        assertOverridePath(
          graph,
          copiedLayerIds,
          referencedSetId,
          override.layerPath,
          original.layerPath,
        );
      }
      expect(matched.size).toBe(expected.length);
    }
  }
}

/**
 * The reference-bearing state of every node that existed BEFORE a duplicate —
 * a duplicate reads its sources and must never write to them.
 */
export function referenceSnapshot(
  graph: SceneGraphLike,
  ids: ReadonlySet<string>,
): string {
  return JSON.stringify(
    [...graph.getAllNodes().values()]
      .filter((node) => ids.has(node.id))
      .map((node) => ({
        id: node.id,
        parentId: node.parentId,
        componentSet: node.components.componentSet ?? null,
        instance: node.components.instance ?? null,
        instanceOverrides: node.components.instanceOverrides ?? null,
        componentLayer: node.components.componentLayer ?? null,
        componentPropertyDefs: node.components.componentPropertyDefs ?? null,
        componentPropertyRefs: node.components.componentPropertyRefs ?? null,
        componentProperties: node.components.componentProperties ?? null,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  );
}
