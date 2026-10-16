import { snapshotOwnedEmptyStrokes } from '../nodes/ownedLayoutInputs';
import { assignNumberedNodeNames } from './assignNumberedNodeNames';
import { calculateContainerWrap } from './containerWrapPlacement';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { SceneGraph } from '../scene/SceneGraph';
import { normalizeTransformForWrite } from '../nodes/normalizeTransformForWrite';
import type {
  BaseNode,
  SceneNodeSnapshot,
  NodeType,
  TransformComponent,
} from '../nodes/types';
import {
  pruneEmptyAncestors,
  visitEmptyAncestors,
} from './pruneEmptyAncestors';
import { snapshotInferredFlexLayout } from '../layout/inference';
import type { FlexLayout } from '../layout/flex/types';
import {
  snapshotPreparedFixedRootFlex,
  hasCanonicalPreparedFixedRootFlexEnvironment,
  type PreparedFixedRootFlexCommit,
  type PreparedFixedRootFlexSnapshot,
} from './preparedFixedRootFlex';
const nativeMutationRevision = SceneGraph.readNativeMutationRevision;
const nativeRevision = SceneGraph.readNativeRevision;

// A completion must not retain the preparation's placement, node lists or maps.
function fixedRootCompletion(
  graph: SceneGraphLike,
  rootId: string,
  version: number,
) {
  let entered = false;
  let committed = false;
  let consumed = false;
  return {
    enter(canonical: boolean) {
      entered = canonical;
    },
    finish(canonical: boolean) {
      committed = entered && canonical;
    },
    take(): PreparedFixedRootFlexCommit | undefined {
      if (consumed) return undefined;
      consumed = true;
      if (
        Object.getOwnPropertyDescriptor(
          SceneGraph,
          'readNativeMutationRevision',
        )?.value !== nativeMutationRevision ||
        Object.getOwnPropertyDescriptor(SceneGraph, 'readNativeRevision')
          ?.value !== nativeRevision
      )
        return undefined;
      const current = nativeMutationRevision(graph);
      return committed &&
        current?.complete === true &&
        current.version === version + 1
        ? { graph, rootId, version: current.version }
        : undefined;
    },
  };
}

/** Apply the shared raw placement through the caller's existing write policy. */
export function wrapInContainer(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  nameBase?: string,
): string | null {
  const placement = calculateContainerWrap(graph, nodeIds, type);
  if (!placement) return null;
  const {
    nodes,
    oldParentIds,
    wrapper,
    parentId,
    localBounds,
    localPositions,
    slot,
  } = placement;

  graph.batchUpdate(() => {
    assignNumberedNodeNames(graph, [wrapper], nameBase);
    if (graph.addNodeWithReparentedChildren) {
      graph.addNodeWithReparentedChildren(wrapper, parentId, slot, nodeIds, {
        preserveFractionalTransform: true,
      });
    } else {
      graph.addNode(wrapper, parentId, slot, {
        preserveFractionalTransform: true,
      });
      for (const node of nodes) graph.moveNode(node!.id, wrapper.id);
    }
    for (const node of nodes) {
      const local = localPositions.get(node!.id)!;
      graph.updateComponent(
        node!.id,
        'transform',
        {
          x: local.x - localBounds.x,
          y: local.y - localBounds.y,
        },
        { preserveFractionalTransform: true },
      );
    }
    pruneEmptyAncestors(graph, oldParentIds);
  });

  return wrapper.id;
}

export interface PreparedWrapTransform {
  readonly transform: Partial<TransformComponent>;
  readonly preserveFractionalTransform: boolean;
}

export interface PreparedContainerWrapRead {
  getNode(id: string): SceneNodeSnapshot | undefined;
  getParentId(id: string): string | null | undefined;
  getChildIds(parentId: string): readonly string[];
  getRootIds(): readonly string[];
  getRevision(): number | string;
}

export interface PreparedContainerWrap {
  readonly container: BaseNode;
  project(container?: BaseNode): PreparedContainerWrapRead;
  materialize(
    container: BaseNode,
    transforms: ReadonlyMap<string, PreparedWrapTransform>,
  ): void;
}

// In-flight native capabilities; weak owner keys and explicit consume/teardown.
const fixedRootFlexPreparations = new WeakMap<
  PreparedContainerWrap,
  {
    readonly container: BaseNode;
    readonly project: PreparedContainerWrap['project'];
    readonly materialize: PreparedContainerWrap['materialize'];
    take(): PreparedFixedRootFlexSnapshot | undefined;
  }
>();

/** Foreign, exposed, replaced or consumed preparations use normal projection. */
export function takePreparedFixedRootFlexSnapshot(
  prepared: PreparedContainerWrap,
  container: BaseNode,
): PreparedFixedRootFlexSnapshot | undefined {
  const capability = fixedRootFlexPreparations.get(prepared);
  if (!capability) return undefined;
  fixedRootFlexPreparations.delete(prepared);
  const owns = (key: string, expected: unknown): boolean => {
    const descriptor = Object.getOwnPropertyDescriptor(prepared, key);
    return (
      descriptor !== undefined &&
      'value' in descriptor &&
      descriptor.value === expected
    );
  };
  return container === capability.container &&
    owns('container', container) &&
    owns('project', capability.project) &&
    owns('materialize', capability.materialize)
    ? capability.take()
    : undefined;
}

/** Native, single-use wrapping preparation; unsafe readers decline with undefined. */
export function prepareWrapInContainer(
  graph: SceneGraphLike,
  nodeIds: string[],
  type: Extract<NodeType, 'frame' | 'section' | 'group'>,
  nameBase?: string,
  inferredFlexLayout?: FlexLayout,
): PreparedContainerWrap | null | undefined {
  const source = SceneGraph.readNativeMutationRevision(graph);
  if (!source?.complete) return undefined;
  const childIds = [...nodeIds];
  const selected = new Set(childIds);
  if (selected.size !== childIds.length) return undefined;
  const placement = calculateContainerWrap(
    graph,
    childIds,
    type,
    source.version,
  );
  if (!placement) return null;
  const { wrapper, parentId, slot } = placement;
  assignNumberedNodeNames(graph, [wrapper], nameBase);
  const inferredLayout =
    inferredFlexLayout === undefined
      ? undefined
      : snapshotInferredFlexLayout(inferredFlexLayout);
  const container: BaseNode = {
    ...wrapper,
    parentId,
    components: {
      ...wrapper.components,
      ...(inferredLayout && {
        children: {
          ...wrapper.components.children!,
          flexLayout: inferredLayout,
        },
      }),
      transform: normalizeTransformForWrite(
        wrapper.type,
        wrapper.components.transform,
        { preserveFractionalTransform: true },
      ),
    },
  };
  const containerId = container.id;
  const containerType = container.type;
  let completion: ReturnType<typeof fixedRootCompletion> | undefined;
  const projected = new Map<string, BaseNode>();
  for (const node of placement.nodes) {
    const local = placement.localPositions.get(node!.id)!;
    const position = normalizeTransformForWrite(
      node!.type,
      {
        x: local.x - placement.localBounds.x,
        y: local.y - placement.localBounds.y,
      },
      { preserveFractionalTransform: true },
    );
    projected.set(node!.id, {
      ...node!,
      parentId: containerId,
      components: {
        ...node!.components,
        transform: { ...node!.components.transform, ...position },
      },
    });
  }

  // Each original parent list is read once. Insert at the OLD stacking slot
  // before removing selected children; filtering first would shift that slot.
  const originalLists = new Map<string | null, readonly string[]>();
  const originalList = (id: string | null): readonly string[] => {
    let list = originalLists.get(id);
    if (list === undefined) {
      list = graph.getChildIds(id);
      originalLists.set(id, list);
    }
    return list;
  };
  const destination = [...originalList(parentId)];
  destination.splice(slot ?? destination.length, 0, containerId);
  originalLists.set(parentId, destination);
  originalLists.set(containerId, childIds);
  const remaining = new Map<string | null, Set<string>>();
  const remainingChildren = (id: string | null): Set<string> => {
    let children = remaining.get(id);
    if (children === undefined) {
      children = new Set(
        id === containerId
          ? childIds
          : originalList(id).filter((child) => !selected.has(child)),
      );
      remaining.set(id, children);
    }
    return children;
  };
  remainingChildren(parentId);
  const removed = new Set<string>();
  const nodeAt = (id: string) =>
    removed.has(id) ? undefined : graph.getNode(id);
  const hasRemainingChildren = (id: string) => remainingChildren(id).size > 0;
  const visit = (
    id: string,
    node: SceneNodeSnapshot,
  ): string | null | false => {
    // Legacy permits selected ancestors as well as descendants. Its live
    // pruning remains the fallback when that could remove a selected group.
    if (selected.has(id)) return false;
    removed.add(id);
    remainingChildren(node.parentId).delete(id);
    return node.parentId;
  };
  for (const oldParentId of placement.oldParentIds) {
    if (
      !visitEmptyAncestors([oldParentId], nodeAt, hasRemainingChildren, visit)
    )
      return undefined;
    // Non-group old parents still lose all moved children in the prepared read.
    remainingChildren(oldParentId);
  }
  const lists = new Map<string | null, readonly string[]>();
  for (const [id, original] of originalLists) {
    const children = remaining.get(id);
    lists.set(
      id,
      children === undefined
        ? original
        : original.filter((child) => children.has(child)),
    );
  }
  let consumed = false;
  const assertActive = (): void => {
    if (consumed)
      throw new Error('Prepared container wrap is already consumed');
  };
  const assertSource = (): void => {
    const current = SceneGraph.readNativeMutationRevision(graph);
    if (!current?.complete || current.version !== source.version)
      throw new Error('Prepared container wrap source is stale');
  };
  const checkContainer = (value: BaseNode): void => {
    if (
      value.id !== containerId ||
      value.type !== containerType ||
      value.parentId !== parentId
    )
      throw new Error(
        'Prepared container identity, type and parent must stay fixed',
      );
  };
  assertSource();

  const prepared: PreparedContainerWrap = {
    container,
    project(value = container) {
      fixedRootFlexPreparations.delete(prepared);
      assertActive();
      checkContainer(value);
      assertSource();
      const projectedContainer: BaseNode = {
        ...value,
        components: {
          ...value.components,
          transform: normalizeTransformForWrite(
            value.type,
            value.components.transform,
            { preserveFractionalTransform: true },
          ),
        },
      };
      return {
        getNode(id) {
          assertActive();
          if (removed.has(id)) return undefined;
          return id === containerId
            ? projectedContainer
            : (projected.get(id) ?? graph.getNode(id));
        },
        getParentId(id) {
          assertActive();
          if (removed.has(id)) return undefined;
          return id === containerId
            ? parentId
            : projected.has(id)
              ? projected.get(id)!.parentId
              : graph.getNode(id)?.parentId;
        },
        getChildIds(id) {
          assertActive();
          return removed.has(id)
            ? []
            : (lists.get(id) ?? graph.getChildIds(id));
        },
        getRootIds() {
          assertActive();
          return lists.get(null) ?? graph.getRootIds();
        },
        getRevision() {
          assertActive();
          const current = SceneGraph.readNativeMutationRevision(graph);
          return current?.complete
            ? current.version
            : 'unavailable-native-wrap';
        },
      };
    },
    materialize(value, transforms) {
      fixedRootFlexPreparations.delete(prepared);
      assertActive();
      consumed = true;
      try {
        checkContainer(value);
        const finalContainer = {
          ...value,
          components: {
            ...value.components,
            transform: {
              ...normalizeTransformForWrite(
                value.type,
                value.components.transform,
                { preserveFractionalTransform: true },
              ),
              ...normalizeTransformForWrite(
                value.type,
                transforms.get(containerId)?.transform ?? {},
                {
                  preserveFractionalTransform:
                    transforms.get(containerId)?.preserveFractionalTransform,
                },
              ),
            },
          },
        };
        const preserveContainer = true;
        assertSource();
        graph.batchUpdate(
          () => {
            // beforeTransaction callbacks have run. A swapped mediator or
            // changed intrinsic cannot certify a closed native completion.
            if (completion) {
              completion.enter(
                hasCanonicalPreparedFixedRootFlexEnvironment() &&
                  ownsNativeMediators(),
              );
            }
            // Existing identities are preflighted before parent/top-level writes.
            // Each mandatory author XY and derived remainder share one writer call.
            for (const id of childIds) {
              if (!graph.getNode(id)) continue;
              const authored = projected.get(id)!.components.transform;
              const derived = transforms.get(id);
              const derivedTransform =
                derived === undefined
                  ? undefined
                  : normalizeTransformForWrite(
                      projected.get(id)!.type,
                      derived.transform,
                      derived,
                    );
              graph.updateComponent(
                id,
                'transform',
                {
                  ...derivedTransform,
                  x: derivedTransform?.x ?? authored.x,
                  y: derivedTransform?.y ?? authored.y,
                },
                {
                  authoredPosition: true,
                  reconcileTransform: true,
                  preserveFractionalTransform: true,
                },
              );
            }
            for (const [id, row] of transforms) {
              if (id === containerId || selected.has(id) || removed.has(id))
                continue;
              if (!graph.getNode(id)) continue;
              graph.updateComponent(id, 'transform', row.transform, {
                reconcileTransform: true,
                preserveFractionalTransform: row.preserveFractionalTransform,
              });
            }
            graph.addNodeWithReparentedChildren!(
              finalContainer,
              parentId,
              slot,
              childIds,
              {
                preserveFractionalTransform: preserveContainer,
              },
            );
            for (const id of removed) graph.removeNodeOnly(id);
          },
          { expectedVersion: source.version },
        );
        completion?.finish(
          hasCanonicalPreparedFixedRootFlexEnvironment() &&
            ownsNativeMediators(),
        );
      } finally {
        projected.clear();
        lists.clear();
        originalLists.clear();
        for (const children of remaining.values()) children.clear();
        remaining.clear();
        selected.clear();
        removed.clear();
        childIds.length = 0;
        placement.nodes.length = 0;
        placement.localPositions.clear();
        placement.oldParentIds.clear();
      }
    },
  };
  const nativeProject = prepared.project;
  const nativeMaterialize = prepared.materialize;
  const ownsNativeMediators = () =>
    Object.getOwnPropertyDescriptor(prepared, 'container')?.value ===
      container &&
    Object.getOwnPropertyDescriptor(prepared, 'project')?.value ===
      nativeProject &&
    Object.getOwnPropertyDescriptor(prepared, 'materialize')?.value ===
      nativeMaterialize;
  // The captured identity cannot change. Other wrappers use the shared general
  // projection without preparing a capability that must reject them later.
  if (inferredLayout && parentId === null && containerType === 'frame') {
    // Container bags are public; their exact construction identities must
    // survive, with data descriptors checked before any value is read.
    const originalComponents = container.components;
    const originalTransform = originalComponents.transform;
    const originalChildren = originalComponents.children!;
    const inferredNested = new Map<string, object>([
      ['sizing', inferredLayout.sizing],
      ['alignment', inferredLayout.alignment],
      ['distribution', inferredLayout.distribution],
      ['counterAxis', inferredLayout.counterAxis],
      ['padding', inferredLayout.padding],
    ]);
    const plainData = (value: object): boolean =>
      Object.getPrototypeOf(value) === Object.prototype &&
      Reflect.ownKeys(value).every(
        (key) => 'value' in Object.getOwnPropertyDescriptor(value, key)!,
      );
    const ownValue = (value: object, key: string): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor && 'value' in descriptor ? descriptor.value : undefined;
    };
    fixedRootFlexPreparations.set(prepared, {
      container,
      project: prepared.project,
      materialize: prepared.materialize,
      take() {
        assertActive();
        if (
          !plainData(container) ||
          ownValue(container, 'components') !== originalComponents ||
          !plainData(originalComponents) ||
          ownValue(originalComponents, 'transform') !== originalTransform ||
          ownValue(originalComponents, 'children') !== originalChildren ||
          !plainData(originalTransform) ||
          !plainData(originalChildren) ||
          ownValue(originalChildren, 'flexLayout') !== inferredLayout ||
          !plainData(inferredLayout) ||
          [
            'sizing',
            'alignment',
            'distribution',
            'counterAxis',
            'padding',
          ].some((key) => {
            const value = ownValue(inferredLayout, key);
            // Those exact objects are constructor-owned and were never passed to
            // external code separately; replacements must decline BEFORE reflection.
            return (
              value !== inferredNested.get(key) ||
              !plainData(inferredNested.get(key)!)
            );
          })
        )
          return undefined;
        const strokes = snapshotOwnedEmptyStrokes(
          ownValue(originalComponents, 'strokes'),
        );
        if (!strokes) return undefined;
        checkContainer(container);
        assertSource();
        const snapshotContainer: BaseNode = {
          ...container,
          components: {
            ...originalComponents,
            appearance: originalComponents.appearance,
            strokes,
            transform: { ...originalTransform },
            children: {
              ...originalChildren,
              flexLayout: {
                ...inferredLayout,
                sizing: { ...inferredLayout.sizing },
                alignment: { ...inferredLayout.alignment },
                distribution: { ...inferredLayout.distribution },
                counterAxis: { ...inferredLayout.counterAxis },
                padding: { ...inferredLayout.padding },
              },
            },
          },
        };
        const snapshot = snapshotPreparedFixedRootFlex(snapshotContainer, [
          ...projected.values(),
        ]);
        if (!snapshot) return undefined;
        // Admission proves primitive geometry and the canonical precision reader
        // before normalization; declining must not run borrowed coercions twice.
        snapshot.container.components.transform = normalizeTransformForWrite(
          container.type,
          snapshot.container.components.transform,
          { preserveFractionalTransform: true },
        );
        completion = fixedRootCompletion(graph, containerId, source.version);
        return { ...snapshot, completeCommit: completion.take };
      },
    });
  }
  return prepared;
}
