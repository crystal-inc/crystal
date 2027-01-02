import { visitSceneHierarchy } from '../scene/visitSceneHierarchy';
import * as Y from 'yjs';
import type { BaseNode, NodeComponents, NodeType } from '../nodes/types';
import {
  createStandaloneTextFragment,
  textFragmentToPmJson,
  type TextDocJson,
} from '../nodes/text/textDocFragment';
import { getVariantsOf } from '../scene/componentHelpers';
import { axisInText, type VariantAxis } from '../scene/componentIdentity';
import { variantValuesFor } from '../scene/componentProperties';
import { SceneGraph } from '../scene/SceneGraph';
import { portableTextFillSources } from '../scene/textFillSourceHydration';
import { readVariantProperties } from '../scene/variantProperties';
import {
  nativeInstanceTextRangeMapper,
  reanchorNativeInstanceTextRanges,
} from './nativeSceneTextRanges';
import {
  canonicalJsonStringify,
  cloneCanonicalJson,
  deepFreeze,
  hashCanonicalJsonValue,
} from '@repo/shared';
import {
  assertExactKeys,
  assertNonEmptyString,
  assertPlainObject,
  NODE_TYPES,
  referencedNodeIds,
  validateComponents,
  withPathSubPathDefaults,
} from './nativeSceneComponentValidation';
import {
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  type NativeSceneNodeComponentsSnapshot,
  type NativeSceneNodeSnapshot,
  type NativeSceneSnapshotV4,
  type NativeTextComponentSnapshot,
} from './nativeSceneSnapshotTypes';
import {
  componentPropertyDefinitionOwnerOf,
  indexComponentPropertyDefinitionOwners,
  validateNativeSceneReferenceSemantics,
} from './nativeSceneReferenceValidation';

export {
  NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  type NativeSceneNodeComponentsSnapshot,
  type NativeSceneNodeSnapshot,
  type NativeSceneReadonly,
  /** The version-stable alias. Prefer it over `…V4` so a version bump does not touch consumers. */
  type NativeSceneSnapshot,
  type NativeSceneSnapshotV4,
  type NativeTokenThemeOverridesSnapshot,
  type NativeTextComponentSnapshot,
} from './nativeSceneSnapshotTypes';

// Owned by the recursively frozen, defensively cloned result. Foreign inputs (even
// shallow-frozen ones) are validated on each admission. Entries die with their snapshot.
const verifiedSnapshots = new WeakMap<object, { digest?: string }>();

function isVerifiedSnapshot(
  candidate: unknown,
): candidate is NativeSceneSnapshotV4 {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    verifiedSnapshots.has(candidate)
  );
}

function validateAndCloneSnapshot(candidate: unknown): NativeSceneSnapshotV4 {
  if (isVerifiedSnapshot(candidate)) return candidate;
  const input = cloneCanonicalJson(candidate, {
    label: 'snapshot',
    maxBytes: NATIVE_SCENE_SNAPSHOT_LIMITS.maxCanonicalJsonBytes,
    beforeArrayAllocation: ({ path, length }) => {
      if (path === 'snapshot.nodes') {
        if (length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes)
          throw new Error('snapshot has too many nodes');
      } else if (path === 'snapshot.rootIds') {
        if (length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots)
          throw new Error('snapshot has too many roots');
      }
    },
  });
  assertPlainObject(input, 'snapshot');
  assertExactKeys(
    input,
    new Set(['schemaVersion', 'nodes', 'rootIds']),
    'snapshot',
  );
  if (input.schemaVersion !== 4)
    throw new Error('Unsupported native scene snapshot schemaVersion');
  if (!Array.isArray(input.nodes) || !Array.isArray(input.rootIds))
    throw new Error('snapshot nodes/rootIds must be arrays');
  if (input.nodes.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes)
    throw new Error('snapshot has too many nodes');
  if (input.rootIds.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots)
    throw new Error('snapshot has too many roots');

  const nodes = input.nodes as unknown[];
  const rootIds = input.rootIds as unknown[];
  const byId = new Map<string, NativeSceneNodeSnapshot>();
  for (const [index, candidate] of nodes.entries()) {
    assertPlainObject(candidate, `snapshot.nodes[${index}]`);
    assertExactKeys(
      candidate,
      new Set(['id', 'type', 'name', 'parentId', 'components']),
      `snapshot.nodes[${index}]`,
    );
    assertNonEmptyString(candidate.id, `snapshot.nodes[${index}].id`);
    if (byId.has(candidate.id))
      throw new Error(`Duplicate node id "${candidate.id}"`);
    if (!NODE_TYPES.has(candidate.type as NodeType))
      throw new Error(`Unknown node type for "${candidate.id}"`);
    if (typeof candidate.name !== 'string')
      throw new Error(`Node "${candidate.id}" has invalid name`);
    if (candidate.parentId !== null && typeof candidate.parentId !== 'string')
      throw new Error(`Node "${candidate.id}" has invalid parent`);
    try {
      validateComponents(
        candidate.components,
        `snapshot.nodes[${index}].components`,
      );
    } catch (error) {
      throw new UnrenderableSnapshotNodeError(candidate.id, error);
    }
    byId.set(candidate.id, candidate as unknown as NativeSceneNodeSnapshot);
  }

  const seenRoots = new Set<string>();
  for (const [index, rootId] of rootIds.entries()) {
    assertNonEmptyString(rootId, `snapshot.rootIds[${index}]`);
    if (seenRoots.has(rootId)) throw new Error(`Duplicate root id "${rootId}"`);
    seenRoots.add(rootId);
    const root = byId.get(rootId);
    if (!root) throw new Error(`Missing root "${rootId}"`);
    if (root.parentId !== null) {
      const parent = byId.get(root.parentId);
      if (
        !parent?.components.componentSet ||
        !root.components.componentVariant ||
        rootIds.includes(root.parentId)
      ) {
        throw new Error(`Non-canonical root "${rootId}" has a parent`);
      }
    }
  }

  const children = new Map<string, string[]>();
  const detached: string[] = [];
  for (const node of byId.values()) {
    if (node.parentId === null) detached.push(node.id);
    else {
      if (!byId.has(node.parentId))
        throw new Error(
          `Node "${node.id}" has missing parent "${node.parentId}"`,
        );
      const list = children.get(node.parentId) ?? [];
      list.push(node.id);
      children.set(node.parentId, list);
    }
  }
  // Transport authored layout unchanged, including dormant Hug/Fill dependencies.
  // createRuntimeFlexState owns their context-dependent resolution, as on the canvas.

  // Parent links are single-valued and every non-null parent was validated above.
  // A node unreachable from all detached roots therefore belongs to (or descends from) a cycle.
  const reachable = new Set<string>();
  visitSceneHierarchy(detached, (id) => {
    reachable.add(id);
    return children.get(id);
  });
  if (reachable.size !== byId.size) {
    const id = [...byId.keys()].find((id) => !reachable.has(id));
    throw new Error(
      `Scene hierarchy contains a cycle in the ancestry of "${id}"`,
    );
  }

  const definitionOwners = indexComponentPropertyDefinitionOwners(
    byId.values(),
  );

  for (const node of byId.values()) {
    for (const ref of referencedNodeIds(
      node,
      (id) => byId.get(id),
      (candidate, definitionId) =>
        componentPropertyDefinitionOwnerOf(
          candidate,
          definitionId,
          byId,
          definitionOwners,
        ),
    )) {
      if (!byId.has(ref))
        throw new Error(
          `Node "${node.id}" has missing component reference "${ref}"`,
        );
    }
  }
  validateNativeSceneReferenceSemantics(byId, children, definitionOwners);

  const permitted = new Set<string>();
  const dependencyQueue = [...(rootIds as string[])];
  for (const rootId of rootIds as string[]) {
    const root = byId.get(rootId)!;
    const parent = root.parentId ? byId.get(root.parentId) : undefined;
    if (root.components.componentVariant && parent?.components.componentSet)
      dependencyQueue.push(parent.id);
  }
  const enqueueDependencyRoot = (targetId: string): void => {
    const target = byId.get(targetId)!;
    const parent = target.parentId ? byId.get(target.parentId) : undefined;
    dependencyQueue.push(
      parent?.components.componentSet ? parent.id : target.id,
    );
  };
  const permitSubtree = (rootId: string): void =>
    visitSceneHierarchy([rootId], (id) => {
      if (permitted.has(id)) return;
      permitted.add(id);
      const node = byId.get(id)!;
      for (const ref of referencedNodeIds(
        node,
        (candidateId) => byId.get(candidateId),
        (candidate, definitionId) =>
          componentPropertyDefinitionOwnerOf(
            candidate,
            definitionId,
            byId,
            definitionOwners,
          ),
      )) {
        enqueueDependencyRoot(ref);
      }
      return children.get(id);
    });
  let dependencyCursor = 0;
  while (dependencyCursor < dependencyQueue.length) {
    permitSubtree(dependencyQueue[dependencyCursor++]!);
  }
  if (permitted.size !== byId.size) {
    const unrelated = [...byId.keys()].find((id) => !permitted.has(id))!;
    throw new Error(
      `Snapshot contains unreferenced detached node "${unrelated}"`,
    );
  }

  const expected: string[] = [];
  const ordered = new Set<string>();
  const append = (rootId: string): void =>
    visitSceneHierarchy([rootId], (id) => {
      if (ordered.has(id)) return;
      ordered.add(id);
      expected.push(id);
      return children.get(id);
    });
  for (const id of rootIds as string[]) {
    const root = byId.get(id)!;
    if (root.parentId) {
      let retainedRoot = byId.get(root.parentId)!;
      while (retainedRoot.parentId)
        retainedRoot = byId.get(retainedRoot.parentId)!;
      append(retainedRoot.id);
    }
    append(id);
  }
  for (const id of detached.filter((id) => !seenRoots.has(id)).sort())
    append(id);
  const actual = nodes.map(
    (node) => (node as Record<string, unknown>).id as string,
  );
  if (
    expected.length !== actual.length ||
    expected.some((id, index) => id !== actual[index])
  ) {
    throw new Error(
      'Snapshot nodes are not in canonical root/depth-first order',
    );
  }

  const snapshot = deepFreeze(input as unknown as NativeSceneSnapshotV4);
  verifiedSnapshots.set(snapshot, {});
  return snapshot;
}

function dependencyRoot(graph: SceneGraph, id: string): string {
  const parent = graph.getParent(id);
  return parent?.components.componentSet ? parent.id : id;
}

export function collectNativeSceneSelectedNodeIds(
  snapshot: NativeSceneSnapshotV4,
  rootIds: readonly string[],
): readonly string[] {
  if (rootIds.length === 0)
    throw new Error('Native scene selection must contain at least one root');
  if (rootIds.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots)
    throw new Error('Too many selected snapshot roots');
  const snapshotRoots = new Set(snapshot.rootIds);
  const selected = new Set<string>();
  for (const id of rootIds) {
    if (typeof id !== 'string' || id.length === 0)
      throw new Error('Selected snapshot root ids must be non-empty strings');
    if (selected.has(id)) throw new Error(`Duplicate root id "${id}"`);
    if (!snapshotRoots.has(id)) throw new Error(`Missing root "${id}"`);
    selected.add(id);
  }

  const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const children = new Map<string, string[]>();
  for (const node of snapshot.nodes) {
    if (node.parentId === null) continue;
    const childIds = children.get(node.parentId) ?? [];
    childIds.push(node.id);
    children.set(node.parentId, childIds);
  }
  const definitionOwners = indexComponentPropertyDefinitionOwners(
    byId.values(),
  );
  const included = new Set<string>();
  const pending = [...rootIds];
  let pendingCursor = 0;
  const enqueueDependencyRoot = (targetId: string): void => {
    const target = byId.get(targetId)!;
    const parent = target.parentId ? byId.get(target.parentId) : undefined;
    pending.push(parent?.components.componentSet ? parent.id : target.id);
  };
  const includeSubtree = (rootId: string): void =>
    visitSceneHierarchy([rootId], (id) => {
      if (included.has(id)) return;
      included.add(id);
      const node = byId.get(id)!;
      for (const ref of referencedNodeIds(
        node,
        (candidateId) => byId.get(candidateId),
        (candidate, definitionId) =>
          componentPropertyDefinitionOwnerOf(
            candidate,
            definitionId,
            byId,
            definitionOwners,
          ),
      )) {
        enqueueDependencyRoot(ref);
      }
      return children.get(id);
    });
  while (pendingCursor < pending.length) {
    includeSubtree(pending[pendingCursor++]!);
  }
  return Object.freeze(
    [...included].sort((left, right) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  );
}

/**
 * A node whose own data the snapshot contract refuses. The message names the
 * element, so whoever reads the failure can find it in the document.
 */
export class UnrenderableSnapshotNodeError extends Error {
  readonly nodeId: string;

  constructor(nodeId: string, cause: unknown) {
    super(
      `Node "${nodeId}" cannot be rendered: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause },
    );
    this.nodeId = nodeId;
    this.name = 'UnrenderableSnapshotNodeError';
  }
}

export interface OmittedSnapshotNode {
  readonly id: string;
  /** Why the node was left out; names the element it was left out for. */
  readonly reason: string;
}

export function encodeNativeSceneSnapshot(
  graph: SceneGraph,
  rootIds: readonly string[],
): NativeSceneSnapshotV4 {
  return validateAndCloneSnapshot(encodeSnapshotInput(graph, rootIds));
}

/**
 * {@link encodeNativeSceneSnapshot} for a render that should still draw when one
 * element cannot be: a node whose own data the snapshot contract refuses is left
 * out with its subtree, and so is every node that draws it (an instance of it),
 * each reported in `omitted` with its id. The snapshot itself is validated as
 * strictly as ever. A requested root that cannot be drawn still throws an
 * {@link UnrenderableSnapshotNodeError} naming it.
 */
export function encodeRenderableNativeSceneSnapshot(
  graph: SceneGraph,
  rootIds: readonly string[],
): {
  readonly snapshot: NativeSceneSnapshotV4;
  readonly omitted: readonly OmittedSnapshotNode[];
} {
  const omitted = new Map<string, string>();
  const requested = new Set(rootIds);
  const omit = (id: string, reason: string, cause: unknown): void => {
    if (requested.has(id)) throw new UnrenderableSnapshotNodeError(id, cause);
    omitted.set(id, reason);
  };
  // Every node whose own data is refused is found in one sweep, so a design that
  // repeats one mistake in many elements costs two encodes rather than one per
  // element.
  for (const node of encodeSnapshotInput(graph, rootIds).nodes) {
    try {
      validateComponents(node.components, 'components');
    } catch (error) {
      omit(
        node.id,
        error instanceof Error ? error.message : String(error),
        error,
      );
    }
  }
  // Each pass omits at least one more node, so this ends within the node count.
  for (;;) {
    let input: { nodes: NativeSceneNodeSnapshot[]; rootIds: string[] };
    try {
      input = encodeSnapshotInput(graph, rootIds, omitted);
    } catch (error) {
      if (!(error instanceof OmittedReferenceError)) throw error;
      omit(
        error.nodeId,
        `draws "${error.referenceId}", which cannot be rendered`,
        error,
      );
      continue;
    }
    try {
      return {
        snapshot: validateAndCloneSnapshot(input),
        omitted: [...omitted].map(([id, reason]) => ({ id, reason })),
      };
    } catch (error) {
      if (!(error instanceof UnrenderableSnapshotNodeError)) throw error;
      omit(
        error.nodeId,
        error.cause instanceof Error ? error.cause.message : String(error),
        error,
      );
    }
  }
}

class OmittedReferenceError extends Error {
  readonly nodeId: string;
  readonly referenceId: string;

  constructor(nodeId: string, referenceId: string) {
    super(`Node "${nodeId}" draws omitted node "${referenceId}"`);
    this.nodeId = nodeId;
    this.referenceId = referenceId;
  }
}

function encodeSnapshotInput(
  graph: SceneGraph,
  rootIds: readonly string[],
  omitted: ReadonlyMap<string, string> = new Map(),
): {
  schemaVersion: 4;
  nodes: NativeSceneNodeSnapshot[];
  rootIds: string[];
} {
  const isOmitted = (id: string): boolean =>
    omitted.has(id) ||
    (omitted.size > 0 &&
      graph.getAncestors(id).some((ancestor) => omitted.has(ancestor.id)));
  if (rootIds.length > NATIVE_SCENE_SNAPSHOT_LIMITS.maxRoots)
    throw new Error('Too many snapshot roots');
  const selected = new Set<string>();
  for (const id of rootIds) {
    if (selected.has(id)) throw new Error(`Duplicate root id "${id}"`);
    if (!graph.getNode(id)) throw new Error(`Missing root "${id}"`);
    if (graph.getAncestors(id).some((ancestor) => selected.has(ancestor.id))) {
      throw new Error(
        `Non-canonical root "${id}" is already inside another selected root`,
      );
    }
    selected.add(id);
  }
  for (const id of rootIds) {
    if (
      graph.getDescendants(id).some((descendant) => selected.has(descendant.id))
    ) {
      const redundant = graph
        .getDescendants(id)
        .find((descendant) => selected.has(descendant.id))!;
      throw new Error(
        `Non-canonical root "${redundant.id}" is already inside "${id}"`,
      );
    }
  }

  const included = new Set<string>();
  const dependencyCandidates = new Set<string>();
  const pending = [...rootIds];
  const definitionOwner = (
    snapshotNode: NativeSceneNodeSnapshot,
    definitionId: string,
  ): NativeSceneNodeSnapshot | undefined => {
    let current = graph.getNode(snapshotNode.id);
    while (current) {
      if (
        current.components.componentSet &&
        current.components.componentPropertyDefs?.definitions.some(
          ({ id }) => id === definitionId,
        )
      ) {
        return runtimeNodeToSnapshot(current, current.parentId);
      }
      current = current.parentId ? graph.getNode(current.parentId) : undefined;
    }
    const detachedOwners = [...graph.getAllNodes().values()].filter(
      (candidate) =>
        candidate.components.componentSet &&
        candidate.components.componentPropertyDefs?.definitions.some(
          ({ id }) => id === definitionId,
        ),
    );
    const owner = detachedOwners.length === 1 ? detachedOwners[0] : undefined;
    return owner ? runtimeNodeToSnapshot(owner, owner.parentId) : undefined;
  };
  const includeSubtree = (rootId: string): void => {
    visitSceneHierarchy([rootId], (id) => {
      if (included.has(id) || omitted.has(id)) return;
      const runtime = graph.getNode(id);
      if (!runtime) throw new Error(`Missing scene node "${id}"`);
      included.add(id);
      if (included.size > NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes)
        throw new Error('Snapshot has too many nodes');
      const snapshotNode = runtimeNodeToSnapshot(runtime, runtime.parentId);
      const lookup = (nodeId: string): NativeSceneNodeSnapshot | undefined => {
        const candidate = graph.getNode(nodeId);
        return candidate
          ? runtimeNodeToSnapshot(candidate, candidate.parentId)
          : undefined;
      };
      for (const ref of referencedNodeIds(
        snapshotNode,
        lookup,
        definitionOwner,
      )) {
        if (!graph.getNode(ref))
          throw new Error(
            `Node "${id}" has missing component reference "${ref}"`,
          );
        if (isOmitted(ref)) throw new OmittedReferenceError(id, ref);
        const root = dependencyRoot(graph, ref);
        dependencyCandidates.add(root);
        pending.push(root);
      }
      return graph.getChildIds(id);
    });
  };
  for (const rootId of rootIds) {
    const owningComponentSetId = dependencyRoot(graph, rootId);
    if (owningComponentSetId !== rootId) {
      dependencyCandidates.add(owningComponentSetId);
      pending.push(owningComponentSetId);
    }
  }
  let pendingCursor = 0;
  while (pendingCursor < pending.length) {
    includeSubtree(pending[pendingCursor++]!);
  }
  if (included.size > NATIVE_SCENE_SNAPSHOT_LIMITS.maxNodes)
    throw new Error('Snapshot has too many nodes');

  const selectedClosure = new Set<string>();
  for (const rootId of rootIds) {
    selectedClosure.add(rootId);
    graph
      .getDescendants(rootId)
      .forEach((node) => selectedClosure.add(node.id));
  }
  const dependencies = [...dependencyCandidates]
    .filter((id) => !selectedClosure.has(id))
    .filter(
      (id, _index, all) =>
        !graph.getAncestors(id).some((ancestor) => all.includes(ancestor.id)),
    )
    .sort();
  const dependencyIds = new Set(dependencies);
  const selectedRootParentIds = new Map<string, string | null>();
  const retainedDependencyRootIds = new Map<string, string>();
  for (const id of rootIds) {
    const runtime = graph.getNode(id)!;
    const parent = graph.getParent(id);
    const retainedDependencyRoot =
      runtime.components.componentVariant !== undefined &&
      parent?.components.componentSet &&
      [parent, ...graph.getAncestors(parent.id)].find((candidate) =>
        dependencyIds.has(candidate.id),
      );
    selectedRootParentIds.set(id, retainedDependencyRoot ? parent.id : null);
    if (retainedDependencyRoot)
      retainedDependencyRootIds.set(id, retainedDependencyRoot.id);
  }

  const nodes: NativeSceneNodeSnapshot[] = [];
  const portableInstanceRanges = nativeInstanceTextRangeMapper(graph);
  const variantIdentityOf = variantIdentityReader(graph);
  const emitted = new Set<string>();
  const emit = (rootId: string, rootParentId: string | null): void =>
    visitSceneHierarchy([rootId], (id) => {
      const runtime = graph.getNode(id);
      if (!runtime) throw new Error(`Missing scene node "${id}"`);
      const parentId = id === rootId ? rootParentId : runtime.parentId;
      if (
        selectedRootParentIds.has(id) &&
        selectedRootParentIds.get(id) !== parentId
      )
        return;
      if (emitted.has(id) || omitted.has(id)) return;
      emitted.add(id);
      const properties = portableInstanceRanges(runtime, false);
      const identity = variantIdentityOf(runtime);
      nodes.push(
        runtimeNodeToSnapshot(
          properties || identity
            ? {
                ...runtime,
                components: {
                  ...runtime.components,
                  ...identity,
                  ...(properties && { instanceOverrides: { properties } }),
                },
              }
            : runtime,
          parentId,
        ),
      );
      return graph.getChildIds(id);
    });
  for (const id of rootIds) {
    const retainedDependencyRootId = retainedDependencyRootIds.get(id);
    if (retainedDependencyRootId) emit(retainedDependencyRootId, null);
    emit(id, selectedRootParentIds.get(id)!);
  }
  for (const id of dependencies) emit(id, null);

  return { schemaVersion: 4, nodes, rootIds: [...rootIds] };
}

/**
 * What a set or a variant says of its variant properties. A merge can leave a
 * variant with a value its set does not list, or without one; the snapshot
 * contract refuses that, and with it the whole scene. Only what is missing is
 * filled in: a listed value no variant has is valid, and stays, unless it is no
 * text. Data that is no property is left for the contract to refuse where it is.
 * The reader lives for one snapshot: it reads a set's properties once for all
 * its variants.
 */
function variantIdentityReader(
  graph: SceneGraph,
): (
  node: BaseNode,
) => Pick<NodeComponents, 'componentSet' | 'componentVariant'> | undefined {
  const axesBySet = new Map<string, readonly VariantAxis[] | undefined>();
  const axesOf = (setId: string): readonly VariantAxis[] | undefined => {
    if (!axesBySet.has(setId))
      axesBySet.set(
        setId,
        graph
          .getNode(setId)
          ?.components.componentSet?.variantAxes.map(axisInText),
      );
    return axesBySet.get(setId);
  };
  return (node) => {
    const { componentSet, componentVariant } = node.components;
    if (componentSet) {
      const stored = axesOf(node.id)!;
      const { axes } = readVariantProperties(
        stored,
        getVariantsOf(node.id, (id) => graph.getChildren(id)),
        componentSet.defaultVariantId,
      );
      const variantAxes = stored.map((axis, index) => {
        const held = axes[index]!;
        const values = [...new Set([...axis.values, ...held.values])];
        return {
          ...axis,
          values,
          defaultValue: values.includes(axis.defaultValue)
            ? axis.defaultValue
            : held.defaultValue,
        };
      });
      return { componentSet: { ...componentSet, variantAxes } };
    }
    const axes =
      componentVariant && node.parentId !== null
        ? axesOf(node.parentId)
        : undefined;
    return axes
      ? { componentVariant: { coordinates: variantValuesFor(node, axes) } }
      : undefined;
  };
}

function runtimeNodeToSnapshot(
  node: ReturnType<SceneGraph['getNode']> & {},
  parentId: string | null,
): NativeSceneNodeSnapshot {
  const components: Record<string, unknown> = {};
  for (const [key, component] of Object.entries(node.components)) {
    if (key === 'text') {
      const text = component as NonNullable<typeof node.components.text>;
      components.text = {
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
        leadingTrim: text.leadingTrim,
        hangingPunctuation: text.hangingPunctuation,
        hangingList: text.hangingList,
        doc: textFragmentToPmJson(text.doc),
      };
    } else if (
      key === 'valueSources' &&
      node.components.text &&
      node.components.valueSources
    ) {
      components.valueSources = {
        sources: cloneCanonicalJson(
          portableTextFillSources(
            node.components.text.doc,
            node.components.valueSources.sources,
          ),
        ),
      };
    } else if (key === 'path' && node.components.path) {
      components.path = cloneCanonicalJson({
        ...node.components.path,
        subPaths: withPathSubPathDefaults(node.components.path.subPaths),
      });
    } else if (key === 'themeOverrides') {
      components.themeOverrides = cloneCanonicalJson(component);
    } else {
      components[key] = cloneCanonicalJson(component);
    }
  }
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId,
    components: components as unknown as NativeSceneNodeComponentsSnapshot,
  };
}

export function decodeNativeSceneSnapshot(input: unknown): SceneGraph {
  const snapshot = validateAndCloneSnapshot(input);
  const ydoc = new Y.Doc();
  const graph = new SceneGraph(ydoc, ydoc.getMap<Y.Map<unknown>>('nodes'), {
    kind: 'native-scene-snapshot',
  });
  graph.batchUpdate(() => {
    for (const node of snapshot.nodes) {
      const components: Record<string, unknown> = {};
      for (const [key, component] of Object.entries(node.components)) {
        if (key === 'text') {
          const text = component as NativeTextComponentSnapshot;
          const { doc, ...properties } = cloneCanonicalJson(text);
          components.text = {
            ...properties,
            doc: createStandaloneTextFragment(doc as TextDocJson),
          };
        } else {
          components[key] = cloneCanonicalJson(component);
        }
      }
      graph.addNode(
        {
          id: node.id,
          type: node.type,
          name: node.name,
          parentId: node.parentId,
          components: components as never,
        },
        node.parentId,
        undefined,
        { preserveFractionalTransform: true },
      );
    }
  });
  reanchorNativeInstanceTextRanges(graph);
  return graph;
}

/** The snapshot's hashing projection excludes gradient stop interaction handles. */
function paintWithoutStopIdentity(paint: unknown): unknown {
  if (
    paint === null ||
    typeof paint !== 'object' ||
    !('stops' in paint) ||
    !Array.isArray(paint.stops)
  )
    return paint;
  return { ...paint, stops: paint.stops.map(({ id: _id, ...stop }) => stop) };
}

function paintItemWithoutStopIdentity(item: unknown): unknown {
  return item !== null && typeof item === 'object' && 'paint' in item
    ? { ...item, paint: paintWithoutStopIdentity(item.paint) }
    : item;
}

function textWithoutStopIdentity(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(textWithoutStopIdentity);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === 'attrs' &&
      'type' in value &&
      value.type === 'fills' &&
      child !== null &&
      typeof child === 'object' &&
      'value' in child &&
      Array.isArray(child.value)
        ? { ...child, value: child.value.map(paintItemWithoutStopIdentity) }
        : key === 'content' || key === 'marks'
          ? textWithoutStopIdentity(child)
          : child,
    ]),
  );
}

function overrideWithoutStopIdentity(
  override: NonNullable<
    NativeSceneNodeComponentsSnapshot['instanceOverrides']
  >['properties'][number],
): unknown {
  const { property, value } = override;
  if (value.kind !== 'value') return override;
  const list =
    (property.kind === 'text-field' && property.field === 'fills') ||
    (property.kind === 'component-field' &&
      (property.component === 'fills' || property.component === 'strokes'));
  const paint =
    property.kind === 'collection-item-field' &&
    (property.component === 'fills' || property.component === 'strokes') &&
    property.field === 'paint' &&
    !('stopId' in property);
  return list && Array.isArray(value.value)
    ? {
        ...override,
        value: {
          ...value,
          value: value.value.map(paintItemWithoutStopIdentity),
        },
      }
    : paint
      ? {
          ...override,
          value: { ...value, value: paintWithoutStopIdentity(value.value) },
        }
      : override;
}

function withoutGradientStopIdentity(snapshot: NativeSceneSnapshotV4): unknown {
  return {
    ...snapshot,
    nodes: snapshot.nodes.map((node) => {
      const { fills, strokes, text, instanceOverrides } = node.components;
      return {
        ...node,
        components: {
          ...node.components,
          ...(fills
            ? {
                fills: {
                  ...fills,
                  fills: fills.fills.map(paintItemWithoutStopIdentity),
                },
              }
            : {}),
          ...(strokes
            ? {
                strokes: {
                  ...strokes,
                  strokes: strokes.strokes.map(paintItemWithoutStopIdentity),
                },
              }
            : {}),
          ...(text
            ? { text: { ...text, doc: textWithoutStopIdentity(text.doc) } }
            : {}),
          ...(instanceOverrides
            ? {
                instanceOverrides: {
                  ...instanceOverrides,
                  properties: instanceOverrides.properties.map(
                    overrideWithoutStopIdentity,
                  ),
                },
              }
            : {}),
        },
      };
    }),
  };
}

/**
 * The value snapshot IDENTITY is computed over: the validated snapshot with
 * every gradient stop id removed. Hash THIS (or call `hashNativeSceneSnapshot`)
 * whenever you need a snapshot digest.
 *
 * Mirrors `payloadWithoutHash` in `nativeSceneResources.ts`: a projection the
 * hash function is defined in terms of, exported so the projection and the
 * digest can never drift apart.
 */
export function nativeSceneSnapshotIdentityValue(input: unknown): unknown {
  return withoutGradientStopIdentity(validateAndCloneSnapshot(input));
}

/**
 * The LOSSLESS canonical encoding of a snapshot. Every field survives,
 * gradient stop ids included, so the string can reconstruct the snapshot.
 *
 * Deliberately NOT the hash pre-image: `hashNativeSceneSnapshot` hashes
 * `nativeSceneSnapshotIdentityValue`, which drops stop ids, so
 * `hashNativeSceneSnapshot(x) !== hashCanonicalJsonValue(canonicalize(x))`.
 * Never derive a digest by hashing this string: hash the identity value.
 * (The sibling resource-bundle pair IS symmetric; this one is not.)
 */
export function canonicalizeNativeSceneSnapshot(input: unknown): string {
  return canonicalJsonStringify(validateAndCloneSnapshot(input));
}

/**
 * The snapshot's identity digest: `hashCanonicalJsonValue` of
 * `nativeSceneSnapshotIdentityValue`, so gradient stop ids are EXCLUDED and two
 * visually identical gradients hash the same.
 *
 * This is why it is not `sha256(canonicalizeNativeSceneSnapshot(x))`:
 * canonicalization is lossless and keeps stop ids. Reach for this function (or
 * hash `nativeSceneSnapshotIdentityValue`) rather than hashing the canonical
 * string, or the two digests disagree.
 */
export function hashNativeSceneSnapshot(input: unknown): string {
  const snapshot = validateAndCloneSnapshot(input);
  const verification = verifiedSnapshots.get(snapshot)!;
  return (verification.digest ??= hashCanonicalJsonValue(
    nativeSceneSnapshotIdentityValue(snapshot),
  ));
}

export function parseNativeSceneSnapshot(
  input: unknown,
): NativeSceneSnapshotV4 {
  if (!isVerifiedSnapshot(input)) return validateAndCloneSnapshot(input);
  // Parsing transfers an independent snapshot to its caller. All nested data
  // was cloned and frozen at admission, so owners can share it and its digest.
  const snapshot = Object.freeze({ ...input });
  verifiedSnapshots.set(snapshot, verifiedSnapshots.get(input)!);
  return snapshot;
}

/**
 * Thrown when a declared root is absent from the snapshot, or is present but
 * is not a root. Placement can only be identified against the roots it claims.
 */
export class NativeScenePlacementError extends Error {
  readonly rootId: string;

  constructor(rootId: string) {
    super(`NATIVE_SCENE_PLACEMENT_ROOT_INVALID: ${rootId}`);
    this.name = 'NativeScenePlacementError';
    this.rootId = rootId;
  }
}

/**
 * The projection `hashNativeScenePlacement` is defined in terms of: the
 * declared roots, in the order declared, each with the transform it is placed
 * by.
 *
 * Exported for the same reason as `nativeSceneSnapshotIdentityValue`: a
 * checkpoint's placement is hashed by the server and re-checked by the client,
 * so the pre-image has to be one definition rather than two that agree today.
 */
export function nativeScenePlacementIdentityValue(
  input: unknown,
  rootIds: readonly string[],
): unknown {
  const snapshot = validateAndCloneSnapshot(input);
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const roots = rootIds.map((rootId) => {
    const node = nodes.get(rootId);
    if (node === undefined || node.parentId !== null) {
      throw new NativeScenePlacementError(rootId);
    }
    return { rootId, transform: node.components.transform };
  });
  return { rootIds: [...rootIds], roots };
}

/**
 * The digest of where a snapshot's declared roots are placed.
 *
 * Deliberately narrower than the snapshot digest: it answers "is this going
 * where the checkpoint said it would", so it must not move when unrelated
 * content inside a root changes.
 */
export function hashNativeScenePlacement(
  input: unknown,
  rootIds: readonly string[],
): string {
  return hashCanonicalJsonValue(
    nativeScenePlacementIdentityValue(input, rootIds) as never,
  );
}
