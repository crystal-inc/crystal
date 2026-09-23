import {
  SOURCE_IMPORT_LIMITS,
  type SourceIRProblem,
} from '@repo/engine/import';
import { createAuthoredFlexState } from '@repo/engine/layout';
import { cloneNode, type BaseNode } from '@repo/engine/nodes';
import {
  createInstanceTreeWorkBudget,
  type ComponentIndexReader,
  type InstanceTreeWorkBudget,
  resolveInstanceTreeResult,
  type KeyedResolvedInstanceTree,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  SourceImportValidationError,
  withTransientSourceImportScene,
} from '@repo/workspace/operations';
import {
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
  type SceneGeometryProjectionDiagnostic,
} from '@repo/renderer/geometry-projection';
import type {
  IncompletePenpotAutoLayoutNormalization,
  NormalizedPenpotAutoLayout,
  PenpotNormalizationDiagnostic,
} from './normalizeAutoLayout';

const IMPORT_SETTLEMENT_MAX_PASSES = 8;
const MAX_DIAGNOSTICS = 128;

export interface SettledPenpotAutoLayoutImport {
  readonly status: 'settled';
  readonly container: BaseNode;
  readonly children: readonly BaseNode[];
  /** Complete parents-first dependency island, ready for SourceIR commit. */
  readonly nodes: readonly BaseNode[];
  /** Every root of the complete source page, in source order. */
  readonly rootIds: readonly string[];
  /** Explicit source child manifest, including empty arrays for leaves. */
  readonly childIdsByParent: ReadonlyMap<string, readonly string[]>;
  readonly diagnostics: readonly PenpotNormalizationDiagnostic[];
  readonly truncatedDiagnostics: number;
  readonly passes: number;
  readonly componentOccurrences: number;
}

export type PenpotAutoLayoutSettlement =
  | SettledPenpotAutoLayoutImport
  | IncompletePenpotAutoLayoutNormalization;

export interface SettlePenpotAutoLayoutInput {
  readonly normalized: NormalizedPenpotAutoLayout;
  /** Every independent Flex container on the page, for parent-facing sizing diagnostics. */
  readonly normalizedLayouts?: readonly NormalizedPenpotAutoLayout[];
  /** Page-qualified identity used by same-page component resolution. */
  readonly pageId: string;
  /**
   * Complete, parents-first dependency island. It must include the normalized
   * container/direct children, all descendants and Hug ancestors, and every
   * same-page component source required by an included instance.
   */
  readonly nodes: readonly BaseNode[];
  /** Every root of the complete source page, in source order. */
  readonly rootIds: readonly string[];
  /** Explicit source child manifest, including empty arrays for leaves. */
  readonly childIdsByParent: ReadonlyMap<string, readonly string[]>;
  readonly assets?: ReadonlyMap<string, Uint8Array>;
  readonly imageNodeAssets?: ReadonlyMap<string, string>;
  readonly environment: GeometryProjectionEnvironment;
}

function projectionDiagnostic(
  diagnostic: SceneGeometryProjectionDiagnostic,
): PenpotNormalizationDiagnostic {
  const pending =
    diagnostic.kind === 'missing-bounds' ||
    diagnostic.kind === 'resource-pending' ||
    diagnostic.kind === 'stale-revision';
  const affected = diagnostic.affectedNodeIds.join(', ');
  return {
    code: pending ? 'missing-bounds' : 'unsupported-value',
    field:
      diagnostic.affectedNodeIds.length === 1
        ? `nodes[${diagnostic.affectedNodeIds[0]}].geometry`
        : 'geometry',
    strategy: pending ? 'wait' : 'reject',
    reason: `current geometry projection reported ${diagnostic.kind}${affected ? ` for ${affected}` : ''}`,
  };
}

function failure(
  status: 'pending' | 'rejected',
  normalized: NormalizedPenpotAutoLayout,
  diagnostic: PenpotNormalizationDiagnostic,
): IncompletePenpotAutoLayoutNormalization {
  return failures(status, normalized, [diagnostic]);
}

function failures(
  status: 'pending' | 'rejected',
  normalized: NormalizedPenpotAutoLayout,
  diagnostics: readonly PenpotNormalizationDiagnostic[],
): IncompletePenpotAutoLayoutNormalization {
  const result = withDiagnostics(normalized, diagnostics);
  return {
    status,
    diagnostics: result.diagnostics,
    truncatedDiagnostics: result.truncatedDiagnostics,
  };
}

function withDiagnostics(
  normalized: NormalizedPenpotAutoLayout,
  diagnostics: readonly PenpotNormalizationDiagnostic[],
): NormalizedPenpotAutoLayout {
  let result = normalized;
  for (const diagnostic of diagnostics) {
    if (result.diagnostics.length >= MAX_DIAGNOSTICS) {
      result = {
        ...result,
        truncatedDiagnostics: result.truncatedDiagnostics + 1,
      };
    } else {
      result = {
        ...result,
        diagnostics: [...result.diagnostics, diagnostic],
      };
    }
  }
  return result;
}

function structuralDiagnostic(
  problem: SourceIRProblem,
): PenpotNormalizationDiagnostic {
  switch (problem.kind) {
    case 'malformed-source-ir':
      return {
        code: 'invalid-order',
        field: problem.path,
        strategy: 'reject',
        reason: problem.reason,
      };
    case 'duplicate-node-id':
      return {
        code: 'invalid-order',
        field: `nodes[${problem.nodeId}].id`,
        strategy: 'reject',
        reason: 'source page contains a duplicate node identity',
      };
    case 'unknown-parent':
      return {
        code: 'missing-dependency',
        field: `nodes[${problem.nodeId}].parentId`,
        strategy: 'reject',
        reason: `source parent ${problem.parentId} is absent from the closed page`,
      };
    case 'parents-out-of-order':
      return {
        code: 'invalid-order',
        field: `nodes[${problem.nodeId}].parentId`,
        strategy: 'reject',
        reason: `source parent ${problem.parentId} must precede its child`,
      };
    case 'dangling-root':
      return {
        code: 'invalid-order',
        field: 'rootIds',
        strategy: 'reject',
        reason: `source root ${problem.nodeId} is absent from the page`,
      };
    case 'root-not-root':
      return {
        code: 'invalid-order',
        field: `nodes[${problem.nodeId}].parentId`,
        strategy: 'reject',
        reason: `declared root still references parent ${problem.parentId}`,
      };
    case 'missing-asset':
      return {
        code: 'missing-dependency',
        field: `nodes[${problem.nodeId}].${problem.via}`,
        strategy: 'wait',
        reason: `referenced asset ${problem.hash} is not loaded`,
      };
    case 'illegal-parenting':
      return {
        code: 'unsupported-value',
        field: `nodes[${problem.childId}].parentId`,
        strategy: 'reject',
        reason: `node cannot be parented by ${problem.parentId}`,
      };
    case 'invalid-node':
      return {
        code: 'unsupported-value',
        field: `nodes[${problem.nodeId}]`,
        strategy: 'reject',
        reason: problem.reason,
      };
    case 'resource-limit':
      return {
        code: 'resource-limit',
        field: `pages[${problem.pageIndex}].${problem.resource}`,
        strategy: 'reject',
        reason: `${problem.resource} count ${problem.actual} exceeds ${problem.limit}`,
      };
  }
}

function cloneCanonicalGeometry(node: BaseNode): BaseNode {
  const clone = cloneNode(node, 'variant');
  const positiveZero = (value: number): number =>
    Object.is(value, -0) ? 0 : value;
  clone.components.transform = {
    ...clone.components.transform,
    x: positiveZero(clone.components.transform.x),
    y: positiveZero(clone.components.transform.y),
    width: positiveZero(clone.components.transform.width),
    height: positiveZero(clone.components.transform.height),
    rotation: positiveZero(clone.components.transform.rotation),
    ...(clone.components.transform.skew === undefined
      ? {}
      : { skew: positiveZero(clone.components.transform.skew) }),
  };
  return clone;
}

function graphUsesOnlyCurrentFlex(
  graph: SceneGraphLike,
  nodes: readonly BaseNode[],
): BaseNode | undefined {
  for (const node of nodes) {
    const childrenComponent = node.components.children;
    if (childrenComponent?.flexLayout === undefined) continue;
    const children = graph
      .getChildIds(node.id)
      .map((id) => graph.getNode(id))
      .filter((child): child is BaseNode => child !== undefined);
    if (
      createAuthoredFlexState(node, children, {
        surface: 'penpot-import',
        revision: 'crystal-flex-1',
      }) === null
    ) {
      return node;
    }
  }
  return undefined;
}

function occurrenceUsesOnlyCurrentFlex(
  tree: KeyedResolvedInstanceTree,
): boolean {
  const entries = [
    { key: 0, parentKey: null, node: tree.root.node },
    ...tree.layers.map((layer) => ({
      key: layer.occurrenceKey,
      parentKey: layer.occurrenceParentKey,
      node: layer.node,
    })),
  ];
  const childrenByParent = new Map<number, BaseNode[]>();
  for (const entry of entries) {
    if (entry.parentKey === null) continue;
    const children = childrenByParent.get(entry.parentKey) ?? [];
    children.push(entry.node);
    childrenByParent.set(entry.parentKey, children);
  }
  return entries.every(
    ({ key, node }) =>
      node.components.children?.flexLayout === undefined ||
      createAuthoredFlexState(node, childrenByParent.get(key) ?? [], {
        surface: 'penpot-import-occurrence',
        revision: 'crystal-flex-1',
      }) !== null,
  );
}

function sourceManifestIsClosed(input: SettlePenpotAutoLayoutInput): boolean {
  if (
    input.childIdsByParent.size !== input.nodes.length ||
    input.nodes.some((node) => !input.childIdsByParent.has(node.id))
  ) {
    return false;
  }
  const nodeIds = new Set(input.nodes.map((node) => node.id));
  if ([...input.childIdsByParent.keys()].some((id) => !nodeIds.has(id))) {
    return false;
  }
  const actualRoots = input.nodes
    .filter((node) => node.parentId === null)
    .map((node) => node.id);
  if (
    actualRoots.length !== input.rootIds.length ||
    actualRoots.some((id, index) => id !== input.rootIds[index])
  ) {
    return false;
  }
  const listedChildren = new Set<string>();
  const expectedByParent = new Map<string, string[]>();
  for (const node of input.nodes) {
    if (node.parentId === null) continue;
    const children = expectedByParent.get(node.parentId) ?? [];
    children.push(node.id);
    expectedByParent.set(node.parentId, children);
  }
  for (const parent of input.nodes) {
    const expected = expectedByParent.get(parent.id) ?? [];
    const declared = input.childIdsByParent.get(parent.id)!;
    if (
      expected.length !== declared.length ||
      expected.some((id, index) => id !== declared[index])
    ) {
      return false;
    }
    for (const childId of declared) {
      if (listedChildren.has(childId)) return false;
      listedChildren.add(childId);
    }
  }
  return input.nodes.every(
    (node) => node.parentId === null || listedChildren.has(node.id),
  );
}

function applyParentFacingContainerSizing(
  normalized: NormalizedPenpotAutoLayout,
  nodesById: ReadonlyMap<string, BaseNode>,
): readonly PenpotNormalizationDiagnostic[] {
  const container = nodesById.get(normalized.container.id)!;
  if (container.parentId === null) {
    return (
      [
        ['horizontal', normalized.containerSizing.horizontal],
        ['vertical', normalized.containerSizing.vertical],
      ] as const
    )
      .filter(([, sizing]) => sizing === 'fill')
      .map(([axis]) => ({
        code: 'lossy-normalization',
        field: `nodes[${container.id}].layout.${axis}Sizing`,
        strategy: 'canonicalize' as const,
        reason: `root-level ${axis} Fill has no parent-facing sizing context`,
      }));
  }
  const parent = nodesById.get(container.parentId);
  const direction = parent?.components.children?.flexLayout?.direction;
  if (!parent || !direction) {
    return (
      [
        ['horizontal', normalized.containerSizing.horizontal],
        ['vertical', normalized.containerSizing.vertical],
      ] as const
    )
      .filter(([, sizing]) => sizing === 'fill')
      .map(([axis]) => ({
        code: 'lossy-normalization',
        field: `nodes[${container.id}].layout.${axis}Sizing`,
        strategy: 'canonicalize' as const,
        reason: `${axis} Fill has no current Flex parent-facing sizing context`,
      }));
  }
  const horizontal =
    normalized.containerSizing.horizontal === 'fix'
      ? 'fixed'
      : normalized.containerSizing.horizontal === 'auto'
        ? 'hug'
        : 'fill';
  const vertical =
    normalized.containerSizing.vertical === 'fix'
      ? 'fixed'
      : normalized.containerSizing.vertical === 'auto'
        ? 'hug'
        : 'fill';
  container.components.layoutChild = {
    sizing: { horizontal, vertical },
    participation: container.components.layoutChild?.participation ?? 'flow',
    bounds: container.components.layoutChild?.bounds ?? {
      horizontal: {},
      vertical: {},
    },
  };
  return [];
}

type OccurrenceRootProjection =
  | {
      readonly status: 'ok';
      readonly patches: ReadonlyMap<
        string,
        BaseNode['components']['transform']
      >;
      readonly count: number;
    }
  | {
      readonly status: 'pending' | 'rejected';
      readonly diagnostic: PenpotNormalizationDiagnostic;
    };

function projectOccurrenceRoots(
  graph: SceneGraphLike,
  components: ComponentIndexReader,
  pageId: string,
  nodes: readonly BaseNode[],
  workBudget: InstanceTreeWorkBudget,
): OccurrenceRootProjection {
  const patches = new Map<string, BaseNode['components']['transform']>();
  let count = 0;
  for (const node of nodes) {
    const instance = node.components.instance;
    if (!instance) continue;
    const source = components.resolveComponentSet({
      pageId,
      nodeId: instance.componentSetId,
    });
    const variant = source
      ? components.getVariant({
          pageId: source.address.pageId,
          componentSetId: source.address.nodeId,
          variantId: instance.variantId,
        })
      : undefined;
    if (!source || !variant) {
      return {
        status: 'pending',
        diagnostic: {
          code: 'missing-dependency',
          field: `nodes[${node.id}].instance`,
          strategy: 'wait',
          reason:
            'complete component-set and variant dependencies are required before settlement',
        },
      };
    }
    const occurrence = resolveInstanceTreeResult({
      pageId,
      graph,
      components,
      instanceId: node.id,
      workBudget,
    });
    if (
      occurrence.status !== 'resolved' ||
      !occurrenceUsesOnlyCurrentFlex(occurrence.tree)
    ) {
      const budgetExhausted =
        occurrence.status !== 'resolved' && workBudget.remaining === 0;
      return {
        status: 'rejected',
        diagnostic: {
          code: budgetExhausted ? 'resource-limit' : 'unsupported-value',
          field: `nodes[${node.id}].instance`,
          strategy: 'reject',
          reason: budgetExhausted
            ? 'aggregate component occurrence settlement budget was exhausted'
            : 'component occurrence could not settle through the current Crystal solver',
        },
      };
    }
    const current = graph.getNode(node.id)!.components.transform;
    const resolved = occurrence.tree.root.node.components.transform;
    if (
      current.width !== resolved.width ||
      current.height !== resolved.height
    ) {
      patches.set(node.id, {
        ...current,
        width: resolved.width,
        height: resolved.height,
      });
    }
    count += 1;
  }
  return { status: 'ok', patches, count };
}

/**
 * Runs the repository's current physical and occurrence-aware geometry paths
 * in a validated Workspace-owned scene. Only this function promotes normalized
 * Penpot state to `settled`; callers can then commit its closed island.
 */
export function settlePenpotAutoLayout(
  input: SettlePenpotAutoLayoutInput,
): PenpotAutoLayoutSettlement {
  if (input.nodes.length > SOURCE_IMPORT_LIMITS.maxNodesPerPage) {
    return failure('rejected', input.normalized, {
      code: 'resource-limit',
      field: 'nodes',
      strategy: 'reject',
      reason: `Penpot settlement accepts at most ${SOURCE_IMPORT_LIMITS.maxNodesPerPage} nodes`,
    });
  }
  if (!sourceManifestIsClosed(input)) {
    return failure('rejected', input.normalized, {
      code: 'missing-dependency',
      field: 'nodes.children',
      strategy: 'reject',
      reason:
        'settlement requires an exact root list and explicit child manifest for the complete source page',
    });
  }

  const normalizedLayouts = input.normalizedLayouts ?? [input.normalized];
  const normalizedNodes = normalizedLayouts.flatMap((normalized) => [
    normalized.container,
    ...normalized.children,
  ]);
  const inputById = new Map(input.nodes.map((node) => [node.id, node]));
  if (
    normalizedNodes.some((node) => inputById.get(node.id) !== node) ||
    normalizedLayouts.some((normalized) => {
      const directChildren = input.nodes.filter(
        (node) => node.parentId === normalized.container.id,
      );
      return (
        normalized.children.some(
          (node) => node.parentId !== normalized.container.id,
        ) ||
        directChildren.some(
          (node, index) => node.id !== normalized.children[index]?.id,
        ) ||
        directChildren.length !== normalized.children.length
      );
    })
  ) {
    return failure('rejected', input.normalized, {
      code: 'invalid-order',
      field: 'nodes.order',
      strategy: 'reject',
      reason:
        'settlement nodes must contain the exact normalized container and direct-child order',
    });
  }

  const nodes = input.nodes.map(cloneCanonicalGeometry);
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  let settledNormalized = input.normalized;
  for (const normalized of normalizedLayouts) {
    settledNormalized = withDiagnostics(
      settledNormalized,
      applyParentFacingContainerSizing(normalized, nodesById),
    );
  }
  try {
    return withTransientSourceImportScene(
      input.pageId,
      nodes.map((node) => cloneNode(node, 'variant')),
      {
        rootIds: input.rootIds,
        ...(input.assets ? { assets: input.assets } : {}),
        ...(input.imageNodeAssets
          ? { imageNodeAssets: input.imageNodeAssets }
          : {}),
      },
      ({ graph, components, pageId }) => {
        const incompatible = graphUsesOnlyCurrentFlex(graph, nodes);
        if (incompatible) {
          return failure('rejected', settledNormalized, {
            code: 'unsupported-value',
            field: `nodes[${incompatible.id}].layout`,
            strategy: 'reject',
            reason:
              'normalized Flex state is not accepted by the current Crystal solver',
          });
        }

        const ids = nodes.map((node) => node.id);
        let passes = 0;
        let componentOccurrences = 0;
        let converged = false;
        const occurrenceWorkBudget = createInstanceTreeWorkBudget();
        for (let round = 0; round < IMPORT_SETTLEMENT_MAX_PASSES; round += 1) {
          const occurrences = projectOccurrenceRoots(
            graph,
            components,
            pageId,
            nodes,
            occurrenceWorkBudget,
          );
          if (occurrences.status !== 'ok') {
            return failure(
              occurrences.status,
              settledNormalized,
              occurrences.diagnostic,
            );
          }
          componentOccurrences = occurrences.count;
          for (const nodeId of occurrences.patches.keys()) {
            if (!nodesById.has(nodeId) || !graph.getNode(nodeId)) {
              return failure('rejected', settledNormalized, {
                code: 'unsupported-value',
                field: `nodes[${nodeId}].instance`,
                strategy: 'reject',
                reason:
                  'component occurrence projection returned a patch outside the import',
              });
            }
          }
          graph.batchUpdate(() => {
            for (const [nodeId, transform] of occurrences.patches) {
              nodesById.get(nodeId)!.components.transform = { ...transform };
              graph.updateComponent(nodeId, 'transform', transform);
            }
          });

          const plan = projectSceneGeometry(graph, {
            environment: input.environment,
            allowedNodeIds: ids,
            maxPasses: IMPORT_SETTLEMENT_MAX_PASSES,
          });
          passes += plan.passes;
          if (plan.diagnostics.length > 0) {
            const diagnostics = plan.diagnostics.map(projectionDiagnostic);
            return failures(
              diagnostics.every((diagnostic) => diagnostic.strategy === 'wait')
                ? 'pending'
                : 'rejected',
              settledNormalized,
              diagnostics,
            );
          }
          for (const patch of plan.patches) {
            if (!nodesById.has(patch.nodeId) || !graph.getNode(patch.nodeId)) {
              return failure('rejected', settledNormalized, {
                code: 'unsupported-value',
                field: `nodes[${patch.nodeId}].geometry`,
                strategy: 'reject',
                reason:
                  'current geometry projection returned a patch outside the import',
              });
            }
          }
          graph.batchUpdate(() => {
            for (const patch of plan.patches) {
              nodesById.get(patch.nodeId)!.components.transform = {
                ...patch.transform,
              };
              // The canonical geometry writer preserves fractional Flex
              // placement. Settlement must use the same write semantics or a
              // valid half-pixel result is rounded and requested forever.
              graph.updateComponent(
                patch.nodeId,
                'transform',
                patch.transform,
                patch.preserveFractionalTransform
                  ? { preserveFractionalTransform: true }
                  : undefined,
              );
            }
          });
          if (occurrences.patches.size === 0 && plan.patches.length === 0) {
            converged = true;
            break;
          }
        }
        if (!converged) {
          return failure('rejected', settledNormalized, {
            code: 'unsupported-value',
            field: 'geometry',
            strategy: 'reject',
            reason:
              'component occurrence and physical geometry did not reach a fixed point',
          });
        }

        return {
          status: 'settled',
          container: nodesById.get(input.normalized.container.id)!,
          children: input.normalized.children.map(
            (node) => nodesById.get(node.id)!,
          ),
          nodes,
          rootIds: input.rootIds,
          childIdsByParent: input.childIdsByParent,
          diagnostics: settledNormalized.diagnostics,
          truncatedDiagnostics: settledNormalized.truncatedDiagnostics,
          passes,
          componentOccurrences,
        };
      },
    );
  } catch (error) {
    if (error instanceof SourceImportValidationError) {
      const diagnostics = error.problems.map(structuralDiagnostic);
      return failures(
        diagnostics.every((diagnostic) => diagnostic.strategy === 'wait')
          ? 'pending'
          : 'rejected',
        settledNormalized,
        diagnostics,
      );
    }
    return failure('rejected', settledNormalized, {
      code: 'unsupported-value',
      field: 'geometry',
      strategy: 'reject',
      reason: `current geometry settlement failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
}
