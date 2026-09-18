import {
  canAcceptChild,
  canAcceptChildInGraph,
  cloneNode,
  type BaseNode,
  type NodeComponents,
} from "@repo/engine/nodes";
import { COLLECTION_KEYS, type CollectionKey } from "@repo/engine/scene";
import { isPropertySourceTarget, preparePropertySource, TOKEN_DOMAIN, canBindToken, findReferences, forEachSource, isResolved, resolveTokenValue, resolvedValueToParsedLiteral, type Token } from "@repo/engine/tokens";
import { AtomicError } from "../../atomic";
import {
  isCanonicalWorkspaceActionRunnerFor,
  WorkspaceActionRunner,
} from "../../mutations/WorkspaceActionRunner";
import {
  parseCandidateOperationBodies,
  readCandidateOperationEntries,
  readCandidateOperationEnvelopes,
  type CandidateOperation,
  type CandidateTextDocument,
} from "./candidateOperation";
import {
  buildCandidateInstanceNode,
  type PreparedCandidateInstance,
} from "./createCandidateInstance";
import { buildCandidateNode } from "./buildCandidateNode";
import {
  assertAuthority,
  CandidateAuthorityError,
  mutableRegionOfAuthority,
  parseCandidateAuthority,
} from "./candidateAuthority";
import { assertPatchPreconditions } from "./patchPreconditions";
import {
  hashCandidateSourceMapProjection,
  snapshotCandidateSourceMap,
} from "./candidateSourceMap";
import {
  assertCandidatePlacementTarget,
  CandidatePlacementError,
} from "./candidatePlacementExecution";
import {
  CandidatePlacementContractError,
  type PlaceCandidateRootOperation,
} from "./candidatePlacementContracts";
import { hashCandidatePlacementOperations } from "./candidatePlacementFingerprints";
import { collectNearestTokenThemeOverridesFromNodeLookup } from "../values/effectiveTokenSnapshot";

import {
  CandidateSemanticError,
  type ApplyCandidateOperationsInput,
  type CandidateApplyFailure,
  type CandidateApplyResult,
  type CandidateApplySuccess,
  type CandidateDiagnostic,
  type CandidateExecutionTestSeam,
  type PreparedCandidateBinding,
  type ValidationPlan,
} from "./candidateApplyTypes";
import {
  canBindTokenToTextMark,
  requireAuthorizedImage,
  validateCollectionResourceReference,
  validateImmutableContext,
  validateNodeResourceReferences,
} from "./candidateImmutableResources";
import { executePlan, verifyPlanOnIsolatedClone } from "./candidateExecution";
import {
  assertCandidateReferenceOrder,
  rejectDuplicateNode,
  requireComponentSupport,
  requireParagraph,
  undeclaredTargetError,
  validateBindingTarget,
  validateResolvedBindingValue,
  tokenKey,
} from "./candidateValidationHelpers";

export {
  createCandidateImmutableResourceContext,
  createPreparedCandidateImmutableResourceContext,
  disposePreparedCandidateImmutableResourceContext,
} from "./candidateImmutableResources";
export type {
  ApplyCandidateOperationsInput,
  CandidateApplyFailure,
  CandidateApplyResult,
  CandidateApplySuccess,
  CandidateDiagnostic,
  CandidateExecutionTestSeam,
  CandidateImmutableResourceContext,
  CandidateOperationResourceContext,
  CreateCandidateImmutableResourceContextInput,
  PreparedCandidateImmutableResourceContext,
} from "./candidateApplyTypes";

export interface PreparedCandidateOperationExecution {
  readonly kind: "prepared-candidate-operation-execution";
}

export interface ExecutePreparedCandidateOperationsOptions {
  /** Runs synchronously after fresh validation and before the first write. */
  readonly beforeExecute?: () => void;
  readonly afterOperationApplied?: (operationIndex: number) => void;
}

/** Production hooks evaluated at the final live application boundary. */
export interface ApplyCandidateOperationsOptions {
  readonly beforeExecute?: () => void;
}

const PREPARED_EXECUTIONS = new WeakMap<
  PreparedCandidateOperationExecution,
  ApplyCandidateOperationsInput
>();

export async function applyCandidateOperations(
  input: ApplyCandidateOperationsInput,
  testSeam?: CandidateExecutionTestSeam,
  options: ApplyCandidateOperationsOptions = {},
): Promise<CandidateApplyResult> {
  let prepared: PreparedCandidateOperationExecution;
  try {
    prepared = await prepareCandidateOperationExecution(input, testSeam);
  } catch (cause) {
    return failureFrom(cause);
  }

  try {
    await testSeam?.beforeTargetCommit?.();
  } catch (cause) {
    return failureFrom(
      cause instanceof CandidatePlacementError
        ? cause
        : new CandidateSemanticError(
            "apply-failed",
            null,
            cause instanceof Error ? cause.message : String(cause),
          ),
    );
  }

  // The commit goes through the workspace's ONE labeled-action boundary. The
  // runner opens the same attached atomic (so the batch is still a single
  // undo step), refuses to nest inside another action, and preserves the
  // original throw on `error.cause` — which is what the diagnostic mapping
  // below unwraps.
  const selectedRunner = input.runner;
  if (
    selectedRunner !== undefined &&
    !isCanonicalWorkspaceActionRunnerFor(selectedRunner, input.workspace)
  ) {
    return failureFrom(
      new CandidateSemanticError(
        "invalid-operation",
        null,
        "runner must be attached to the supplied workspace",
      ),
    );
  }
  const runner =
    selectedRunner ??
    new WorkspaceActionRunner(input.workspace, {
      ownerId: "candidate-executor",
    });
  let applyResult: CandidateApplySuccess | undefined;
  const commit = await runner.run("Apply candidate", () => {
    applyResult = executePreparedCandidateOperations(prepared, {
      beforeExecute: options.beforeExecute,
      afterOperationApplied: testSeam?.afterTargetOperationApplied,
    });
  });
  if (!commit.ok) {
    const cause = commit.error.cause ?? commit.error;
    // An authority violation raised by the SECOND validation pass must keep its
    // own code rather than collapsing into `apply-failed`, so it is unwrapped
    // from the atomic exactly like a semantic error.
    const raw = cause instanceof AtomicError ? cause.cause : cause;
    const semanticCause =
      raw instanceof CandidateSemanticError ||
      raw instanceof CandidateAuthorityError ||
      raw instanceof CandidatePlacementError ||
      raw instanceof CandidatePlacementContractError
        ? raw
        : null;
    return failureFrom(
      semanticCause
        ? semanticCause
        : new CandidateSemanticError(
            "apply-failed",
            null,
            commit.error.message,
          ),
    );
  }

  if (!applyResult) {
    return failureFrom(
      new CandidateSemanticError(
        "apply-failed",
        null,
        "Candidate execution committed without a result",
      ),
    );
  }
  return applyResult;
}

/**
 * Package-internal preparation capability shared by the public P4a executor
 * and P4b commit CAS. It carries no caller-readable plan: successful creation
 * proves that the exact live input completed validation and isolated dry-run.
 */
export async function prepareCandidateOperationExecution(
  input: ApplyCandidateOperationsInput,
  testSeam?: Pick<
    CandidateExecutionTestSeam,
    "onDryRunWorkspaceCreated" | "afterDryRunOperationApplied"
  >,
): Promise<PreparedCandidateOperationExecution> {
  const plan = validateBatch(input);
  try {
    await verifyPlanOnIsolatedClone(input, plan, testSeam);
  } catch (cause) {
    throw cause instanceof CandidatePlacementError
      ? cause
      : new CandidateSemanticError(
          "apply-failed",
          null,
          cause instanceof Error ? cause.message : String(cause),
        );
  }
  const prepared: PreparedCandidateOperationExecution = Object.freeze({
    kind: "prepared-candidate-operation-execution",
  });
  // Preserve the original executor's second-live-read semantics: the in-action
  // pass re-snapshots authority, source map, operations, resources, and target
  // state. P4b additionally binds those authored values with its commit CAS.
  PREPARED_EXECUTIONS.set(prepared, input);
  return prepared;
}

/**
 * Package-internal mutation stage. The capability is one-use and identity
 * checked. Crucially, the dry-run plan is never reused: live workspace,
 * authority, resources, and operation inputs are all validated again inside
 * the caller-owned serialized action immediately before writes begin.
 */
export function executePreparedCandidateOperations(
  prepared: PreparedCandidateOperationExecution,
  options: ExecutePreparedCandidateOperationsOptions = {},
): CandidateApplySuccess {
  const input = PREPARED_EXECUTIONS.get(prepared);
  if (!input) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      "Prepared candidate operation execution is unknown or already consumed",
    );
  }
  PREPARED_EXECUTIONS.delete(prepared);
  const plan = validateBatch(input);
  options.beforeExecute?.();
  if (
    plan.introducedBinaryResources.fonts.length > 0 ||
    plan.introducedBinaryResources.images.length > 0
  ) {
    // Staged inside the caller's atomic action, so a later failure restores
    // the registries along with the scene.
    input.workspace.stageBinaryResourcesForAtomic(plan.introducedBinaryResources);
  }
  executePlan(input.workspace, input.page, plan, options.afterOperationApplied);
  return successFromPlan(plan);
}

function successFromPlan(plan: ValidationPlan): CandidateApplySuccess {
  return Object.freeze({
    ok: true,
    rootIds: Object.freeze([...plan.rootIds]),
    operationNativeIds: Object.freeze(
      plan.operationNativeIds.map((ids) => Object.freeze([...ids])),
    ),
    candidateToNativeId: Object.freeze(
      Object.assign(
        Object.create(null) as Record<string, string>,
        plan.candidateToNativeId,
      ),
    ),
    diagnostics: Object.freeze([]),
  });
}

function validateBatch(input: ApplyCandidateOperationsInput): ValidationPlan {
  if (
    input.runner !== undefined &&
    !isCanonicalWorkspaceActionRunnerFor(input.runner, input.workspace)
  ) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      "runner must be attached to the supplied workspace",
    );
  }
  if (input.workspace.getPage(input.page.id) !== input.page) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      `Page "${input.page.id}" is not owned by the supplied workspace`,
    );
  }
  // Body parsing costs a `Y.Doc` round-trip (text marks) or a full snapshot
  // parse (nodes, collection values) PER ENTRY, and this function runs twice —
  // once here, once inside the commit. So the batch's reference structure is
  // checked on the cheap envelope pass first: a batch that can never be legal
  // is rejected before a single body is materialized.
  const entries = readCandidateOperationEntries(input.operations);
  const envelopes = readCandidateOperationEnvelopes(entries);
  const authority = parseCandidateAuthority(input.authority);
  const resources = validateImmutableContext(input, {
    // `candidate-place` is the late live-commit mode. Its frozen snapshot is
    // provenance and execution input, while P4b separately compare-and-swaps
    // the exact placement target. Requiring the entire page to remain equal
    // here would silently widen that CAS and reject unrelated same-page edits.
    requireLiveSnapshotMatch: authority.mode !== "candidate-place",
    // Only an accepted, placed candidate commit brings resources in; a local
    // create or patch must find them already frozen in its own document.
    introduceAbsentBinaryResources: authority.mode === "candidate-place",
  });
  const graph = input.page.sceneGraph;
  const store = input.workspace.tokenStore;

  // Authority first: it is O(n) over already-extracted ids and decides whether
  // this batch may touch these nodes AT ALL, so it precedes every check that
  // assumes the batch is in principle allowed to run.
  assertAuthority(envelopes, authority, resources.nodeIds);
  if (authority.mode === "candidate-place") {
    if (
      authority.authorization.target.kind === "top-level-canvas" &&
      (typeof input.logicalPageId !== "string" ||
        input.logicalPageId.length === 0)
    ) {
      throw new CandidatePlacementError(
        "invalid-placement-contract",
        "logicalPageId is required for top-level candidate placement",
      );
    }
    assertCandidatePlacementTarget({
      graph,
      logicalPageId: input.logicalPageId ?? input.page.id,
      authorization: authority.authorization,
    });
  }
  if (authority.mode === "candidate-patch") {
    // Snapshot the caller-owned Map once per validation pass. Both the global
    // identity and every entry-level precondition below read this same frozen
    // projection, so an in-pass caller mutation cannot split the two checks.
    const parentSourceMap = snapshotCandidateSourceMap(
      input.parentSourceMap ?? new Map(),
    );
    if (
      hashCandidateSourceMapProjection(parentSourceMap) !==
      authority.parentSourceMapHash
    ) {
      throw new CandidateAuthorityError(
        null,
        "Candidate patch parent source-map identity does not match the supplied mapping projection",
      );
    }
    assertPatchPreconditions(graph, authority.preconditions, parentSourceMap);
  }
  assertCandidateReferenceOrder(envelopes, graph, resources, authority);
  const operations = parseCandidateOperationBodies(entries);
  const finalTokenThemeProjection = collectFinalCandidateTokenThemeProjection(operations);

  const createdNodes = new Map<string, BaseNode>();
  const createdNodeHasLayout = new Map<string, boolean>();
  const createdSets = new Set<string>();
  const createdPaths = new Set<string>();
  const availablePaths = new Set(
    resources.tokenPaths.map(({ path }) => path),
  );
  const availableTokens = new Map<string, Token>();
  const createdTokens = new Map<
    string,
    { readonly setId: string; readonly path: string; readonly definition: Token }
  >();
  for (const { setId, path } of resources.tokenPaths) {
    const token = resources.tokensByKey.get(tokenKey(setId, path))!;
    if (availableTokens.has(path)) {
      throw new CandidateSemanticError(
        "duplicate-id",
        null,
        `Immutable token path "${path}" is ambiguous across resource sets`,
      );
    }
    availableTokens.set(path, token);
  }
  const createdCollections = new Set<string>();
  const createdModes = new Set<string>();
  const collectionItems = new Map<string, Map<string, CollectionKey>>();
  const textDocuments = new Map<string, CandidateTextDocument>();
  const rootIds: string[] = [];
  const operationNativeIds: string[][] = [];
  // Prototype-less: callers resolve candidate ids by indexing this map, so an
  // inherited `Object.prototype` member must never answer such a lookup. The
  // parser also rejects the prototype-shaped id names outright.
  const candidateToNativeId: Record<string, string> = Object.create(null);
  const finalCollectionModeIds = new Map<string, string[]>();
  const preparedInstances = new Map<number, PreparedCandidateInstance>();
  const preparedBindings = new Map<number, PreparedCandidateBinding>();
  const mutableRegion = mutableRegionOfAuthority(authority);
  const hydratedGraphTargets = new Set<string>();
  const validationGraphTargets = new Map<string, BaseNode>();

  type CollectionName = "fills" | "strokes" | "effects";
  type CollectionReference = { readonly referenceId?: string };

  const replaceCollectionValidationState = (
    nodeId: string,
    collection: CollectionName,
    entries: readonly CollectionReference[],
    index: number,
  ): void => {
    const byId = getOrCreate(collectionItems, nodeId, () => new Map());
    for (const [referenceId, existingCollection] of byId) {
      if (existingCollection === collection) byId.delete(referenceId);
    }
    for (const entry of entries) {
      if (!entry.referenceId) continue;
      if (byId.has(entry.referenceId)) {
        throw new CandidateSemanticError(
          "duplicate-id",
          index,
          `Duplicate collection item id "${entry.referenceId}" on node "${nodeId}"`,
        );
      }
      byId.set(entry.referenceId, collection);
    }
  };

  const hydrateGraphTargetState = (node: BaseNode, index: number): void => {
    if (hydratedGraphTargets.has(node.id)) return;
    for (const collection of ["fills", "strokes", "effects"] as const) {
      const component = node.components[collection] as
        | Record<CollectionName, readonly CollectionReference[]>
        | undefined;
      replaceCollectionValidationState(
        node.id,
        collection,
        component?.[collection] ?? [],
        index,
      );
    }
    createdNodeHasLayout.set(node.id, node.components.children?.flexLayout != null);
    hydratedGraphTargets.add(node.id);
  };

  /**
   * The full-pass counterpart to the envelope authority check. Batch-created
   * ids resolve from validation state; only graph ids in the parsed mutable
   * region may fall through to live graph state. Every graph-backed target is
   * hydrated once into the same collection/layout validation state the batch
   * maintains for newly created nodes.
   */
  const resolveTargetNode = (nodeId: string, index: number): BaseNode => {
    const created = createdNodes.get(nodeId);
    if (created) return created;
    if (authority.mode !== "candidate-patch" || !mutableRegion.has(nodeId)) {
      throw undeclaredTargetError(nodeId, index, resources);
    }
    const existing =
      validationGraphTargets.get(nodeId) ?? graph.getNode(nodeId);
    if (!existing) {
      throw new CandidateSemanticError(
        "invalid-reference",
        index,
        `Authorized mutable node "${nodeId}" does not exist in the target graph`,
      );
    }
    const validationNode = validationGraphTargets.has(nodeId)
      ? existing
      : cloneNode(existing, "variant");
    validationGraphTargets.set(nodeId, validationNode);
    hydrateGraphTargetState(validationNode, index);
    return validationNode;
  };

  const validationCollectionEntries = (
    node: BaseNode,
    collection: CollectionName,
  ): readonly CollectionReference[] => {
    const component = node.components[collection] as
      | Record<CollectionName, readonly CollectionReference[]>
      | undefined;
    return component?.[collection] ?? [];
  };

  const replaceValidationCollection = (
    node: BaseNode,
    collection: CollectionName,
    entries: readonly CollectionReference[],
  ): void => {
    Object.assign(node.components, {
      [collection]: { [collection]: entries },
    });
  };

  const requireTextTarget = (nodeId: string, index: number): BaseNode => {
    const node = resolveTargetNode(nodeId, index);
    if (node.type !== "text") {
      throw new CandidateSemanticError(
        "incompatible-target",
        index,
        `Text operation target "${nodeId}" must be a text node`,
      );
    }
    return node;
  };

  // The batch is a forest linked by `parentId`, and a parent is always created
  // before its children, so the relational validators `canAcceptChild` runs
  // (instance cycle prevention) can be answered entirely from what the batch
  // has declared so far.
  const childIdsByParent = new Map<string, string[]>();
  const batchAncestors = (nodeId: string): BaseNode[] => {
    const chain: BaseNode[] = [];
    let parentId = createdNodes.get(nodeId)?.parentId ?? null;
    while (parentId !== null) {
      const parent = createdNodes.get(parentId);
      if (!parent) {
        // Fell out of the batch. Under `candidate-patch` that means the chain
        // has reached a PRE-EXISTING parent, and everything above it is real
        // graph state — so the walk continues there instead of stopping. Ending
        // here would hand the relational validators a truncated chain for every
        // insert below the first level, which is the exact hole the graph-wired
        // placement branch exists to close.
        const existing = graph.getNode(parentId);
        if (existing) chain.push(existing, ...graph.getAncestors(parentId));
        break;
      }
      chain.push(parent);
      parentId = parent.parentId;
    }
    return chain;
  };
  const batchDescendants = (nodeId: string): BaseNode[] => {
    // The batch's own subtree UNION the committed one. Disjoint by
    // construction: `rejectDuplicateNode` proves no batch id is already in the
    // graph, and nothing this batch declares is committed until `executePlan`.
    const out: BaseNode[] = [...graph.getDescendants(nodeId)];
    const queue = [...(childIdsByParent.get(nodeId) ?? [])];
    while (queue.length > 0) {
      const id = queue.pop()!;
      const node = createdNodes.get(id);
      if (!node) continue;
      out.push(node);
      queue.push(...(childIdsByParent.get(id) ?? []));
    }
    return out;
  };

  /**
   * The node an `insertNode` parents itself to. A parent DECLARED BY THIS BATCH
   * is not in the graph yet, so it is read from `createdNodes`; a PRE-EXISTING
   * parent (a `candidate-patch` mutable base node) is read from the graph.
   *
   * Reading the graph here grants the batch no reach of its own: `assertAuthority`
   * has already refused every parent id this batch may not touch, so an id that
   * gets this far is one the authority approved.
   */
  const resolveParentNode = (parentId: string, index: number): BaseNode => {
    const created = createdNodes.get(parentId);
    if (created) return created;
    const existing = graph.getNode(parentId);
    if (existing) return existing;
    throw new CandidateSemanticError(
      "invalid-reference",
      index,
      `Node parent "${parentId}" must be created earlier in the batch`,
    );
  };

  /**
   * Every placement in the batch goes through the engine's single source of
   * truth for where a node may live. `SceneGraph.addNode` does NOT enforce it
   * (contrary to the engine README), so without this the candidate path would
   * commit structurally illegal documents — a child under a read-only
   * `instance`, a `section` under a `frame`, a root-only `slice` under a
   * container, a child under any leaf type.
   *
   * Two ancestor/descendant sources, because the parent comes from two places.
   * A parent DECLARED BY THIS BATCH is not in the graph yet, so the walk has to
   * start in the batch; a PRE-EXISTING parent is read from the graph directly.
   * Either way the chain is COMPLETE — `batchAncestors` continues into
   * `graph.getAncestors` the moment it falls out of `createdNodes`, and
   * `batchDescendants` unions the committed subtree — so the relational
   * validators see the whole path to the root at every depth, not just for a
   * depth-1 insert. That completeness is the actual guarantee here; which of the
   * two branches runs is only about where the walk begins.
   *
   * Neither branch has a reachable failure through today's contract, and the
   * reason is worth recording so this is not "simplified away" as dead code:
   * `instance.validate` is the only validator that consults the getters, it
   * early-returns unless the CHILD subtree carries an `instance` component, and
   * `NODE_COMPONENT_KEYS` forbids that component in an `insertNode` payload (a
   * fresh child also has no descendants under either source). The moment a
   * candidate operation can introduce an instance-bearing subtree, this is what
   * stands between a candidate and a component cycle.
   */
  const requireLegalPlacement = (
    parent: BaseNode,
    child: BaseNode,
    index: number,
  ): void => {
    const legal = createdNodes.has(parent.id)
      ? canAcceptChild(
          parent,
          child,
          () => batchAncestors(parent.id),
          batchDescendants,
        )
      : canAcceptChildInGraph(graph, parent, child);

    if (!legal) {
      throw new CandidateSemanticError(
        "incompatible-target",
        index,
        `Node "${child.id}" (${child.type}) may not be placed under "${parent.id}" (${parent.type})`,
      );
    }
  };

  for (const [index, operation] of operations.entries()) {
    switch (operation.kind) {
      case "insertNode": {
        const { id, parentId, type } = operation.node;
        rejectDuplicateNode(id, index, graph, createdNodes);
        const parent =
          parentId === null ? null : resolveParentNode(parentId, index);
        const node = buildCandidateNode(operation.node);
        for (const key of Object.keys(node.components)) {
          requireComponentSupport(type, key as keyof NodeComponents, index);
        }
        if (parent !== null) {
          requireLegalPlacement(parent, node, index);
          getOrCreate(childIdsByParent, parent.id, () => []).push(id);
        }
        createdNodes.set(id, node);
        validateNodeResourceReferences(operation.node, resources, index);
        createdNodeHasLayout.set(
          id,
          operation.node.components.children?.flexLayout != null,
        );
        candidateToNativeId[id] = id;
        if (parentId === null) rootIds.push(id);
        for (const collection of COLLECTION_KEYS) {
          const component = operation.node.components[collection] as
            | {
                readonly [key: string]: readonly {
                  readonly referenceId?: string;
                }[];
              }
            | undefined;
          const entries = component?.[collection] ?? [];
          replaceCollectionValidationState(id, collection, entries, index);
        }
        operationNativeIds.push([id]);
        break;
      }
      case "updateComponent": {
        const target = resolveTargetNode(operation.nodeId, index);
        requireComponentSupport(target.type, operation.patch.component, index);
        if (operation.patch.component === "children") {
          createdNodeHasLayout.set(
            operation.nodeId,
            operation.patch.value.flexLayout != null,
          );
        }
        if (operation.patch.component === "image") {
          requireAuthorizedImage(operation.patch.value.src, resources, index);
        }
        Object.assign(target.components, {
          [operation.patch.component]: {
            ...target.components[operation.patch.component],
            ...structuredClone(operation.patch.value),
          },
        });
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "insertCollectionItem": {
        const target = resolveTargetNode(operation.nodeId, index);
        // Inserting the first item MATERIALIZES the component, so this is a
        // component write and takes the same type gate as `updateComponent`.
        requireComponentSupport(target.type, operation.item.collection, index);
        const byId = getOrCreate(
          collectionItems,
          operation.nodeId,
          () => new Map(),
        );
        if (byId.has(operation.item.id)) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate collection item "${operation.item.id}"`,
          );
        }
        byId.set(operation.item.id, operation.item.collection);
        validateCollectionResourceReference(
          operation.item.value,
          resources,
          index,
        );
        replaceValidationCollection(target, operation.item.collection, [
          ...validationCollectionEntries(target, operation.item.collection),
          structuredClone(operation.item.value),
        ]);
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "updateCollectionItem": {
        const target = resolveTargetNode(operation.nodeId, index);
        const byId = collectionItems.get(operation.nodeId);
        const collection = byId?.get(operation.itemId);
        if (!collection || collection !== operation.patch.collection) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Unknown ${operation.patch.collection} item "${operation.itemId}"`,
          );
        }
        if (operation.patch.value.referenceId !== operation.itemId) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            "Collection patch referenceId must equal itemId",
          );
        }
        validateCollectionResourceReference(
          operation.patch.value,
          resources,
          index,
        );
        replaceValidationCollection(
          target,
          operation.patch.collection,
          validationCollectionEntries(target, operation.patch.collection).map(
            (entry) =>
              entry.referenceId === operation.itemId
                ? structuredClone(operation.patch.value)
                : entry,
          ),
        );
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "removeCollectionItem": {
        const target = resolveTargetNode(operation.nodeId, index);
        const byId = collectionItems.get(operation.nodeId);
        const collection = byId?.get(operation.itemId);
        if (collection === undefined || !byId?.delete(operation.itemId)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Unknown collection item "${operation.itemId}"`,
          );
        }
        replaceValidationCollection(
          target,
          collection,
          validationCollectionEntries(target, collection).filter(
            (entry) => entry.referenceId !== operation.itemId,
          ),
        );
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "setTextContent":
        requireTextTarget(operation.nodeId, index);
        textDocuments.set(operation.nodeId, operation.document);
        operationNativeIds.push([operation.nodeId]);
        break;
      case "applyTextMark": {
        requireTextTarget(operation.nodeId, index);
        const paragraph = requireParagraph(
          textDocuments,
          operation.nodeId,
          operation.range.paragraphId,
          index,
        );
        if (operation.range.to > paragraph.text.length) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            "Text range exceeds paragraph length",
          );
        }
        if (
          operation.mark.type === "fontFamily" &&
          !resources.fontFamilies.has(operation.mark.value)
        ) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Font family "${operation.mark.value}" is not an authorized immutable resource`,
          );
        }
        if (
          operation.mark.type === "hyperlink" &&
          operation.mark.value?.type === "node" &&
          !createdNodes.has(operation.mark.value.value) &&
          !resources.nodeIds.has(operation.mark.value.value)
        ) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Hyperlink node "${operation.mark.value.value}" must be created earlier or authorized as immutable`,
          );
        }
        if (operation.mark.tokenRef !== null) {
          const token = availableTokens.get(operation.mark.tokenRef);
          if (!availablePaths.has(operation.mark.tokenRef) || !token) {
            throw new CandidateSemanticError(
              "invalid-reference",
              index,
              `Text mark token "${operation.mark.tokenRef}" is not authorized`,
            );
          }
          if (!canBindTokenToTextMark(token, operation.mark)) {
            throw new CandidateSemanticError(
              "incompatible-target",
              index,
              `Token "${operation.mark.tokenRef}" is incompatible with ${operation.mark.type}`,
            );
          }
        }
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "applyParagraphAttr":
        requireTextTarget(operation.nodeId, index);
        requireParagraph(
          textDocuments,
          operation.nodeId,
          operation.paragraphId,
          index,
        );
        operationNativeIds.push([operation.nodeId]);
        break;
      case "applyListKind":
        requireTextTarget(operation.nodeId, index);
        {
          const document = textDocuments.get(operation.nodeId)!;
          const ordinals = operation.paragraphIds.map((paragraphId) => {
            requireParagraph(
              textDocuments,
              operation.nodeId,
              paragraphId,
              index,
            );
            return document.paragraphs.findIndex(
              ({ id }) => id === paragraphId,
            );
          });
          if (
            ordinals.some(
              (ordinal, position) => ordinal !== ordinals[0]! + position,
            )
          ) {
            throw new CandidateSemanticError(
              "invalid-operation",
              index,
              "List paragraphIds must be contiguous and in document order",
            );
          }
        }
        operationNativeIds.push([operation.nodeId]);
        break;
      case "createInstance": {
        rejectDuplicateNode(operation.nodeId, index, graph, createdNodes);
        if (!resources.nodeIds.has(operation.componentId)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Component "${operation.componentId}" is not an authorized immutable resource`,
          );
        }
        const component = resources.nodesById.get(operation.componentId);
        if (!component?.components.componentSet) {
          throw new CandidateSemanticError(
            "incompatible-target",
            index,
            `Immutable node "${operation.componentId}" is not a component set`,
          );
        }
        const variant = resources.nodesById.get(
          component.components.componentSet.defaultVariantId,
        );
        if (!variant || !resources.nodeIds.has(variant.id)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            "Component default variant is not an authorized immutable resource",
          );
        }
        const prepared: PreparedCandidateInstance = {
          nodeId: operation.nodeId,
          componentSetId: component.id,
          componentSetName: component.name,
          variantId: variant.id,
          width: variant.components.transform.width,
          height: variant.components.transform.height,
        };
        // Register the INSTANCE node itself, not a bare `frame` — its
        // `instance` component is what makes it read-only, so a later
        // `insertNode` naming it as parent must see the real components bag.
        createdNodes.set(
          operation.nodeId,
          buildCandidateInstanceNode(prepared),
        );
        createdNodeHasLayout.set(operation.nodeId, false);
        candidateToNativeId[operation.nodeId] = operation.nodeId;
        preparedInstances.set(index, prepared);
        rootIds.push(operation.nodeId);
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "applyToken": {
        const target = resolveTargetNode(operation.nodeId, index);
        const key = tokenKey(
          operation.binding.setId,
          operation.binding.path,
        );
        if (!createdPaths.has(key) && !resources.tokenPathKeys.has(key)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Token "${operation.binding.setId}/${operation.binding.path}" is not available`,
          );
        }
        const token =
          createdTokens.get(key)?.definition ??
          (resources.tokenPathKeys.has(key)
            ? resources.tokensByKey.get(key)
            : undefined);
        if (!token) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Immutable token "${operation.binding.setId}/${operation.binding.path}" does not exist`,
          );
        }
        // Resolution is total and tagged: anything but `Resolved` (Missing /
        // Conflict / Cycle / Invalid) means the candidate's binding cannot be
        // honoured from the authorized resources.
        const resolution = resolveTokenValue(
          token.value,
          token.type,
          availableTokens,
        );
        if (!isResolved(resolution)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Token "${operation.binding.path}" cannot be resolved from authorized resources (${resolution.kind})`,
          );
        }
        const resolved = resolution.value;
        const compatible =
          operation.binding.target.kind === "composite"
            ? (TOKEN_DOMAIN.forProperty(
                operation.binding.target.property,
              )?.types.includes(token.type) ?? false)
            : canBindToken(token, operation.binding.target);
        if (!compatible) {
          throw new CandidateSemanticError(
            "incompatible-target",
            index,
            `Token "${operation.binding.path}" is incompatible with its binding target`,
          );
        }
        validateBindingTarget(
          operation.nodeId,
          target.type,
          operation.binding.target,
          collectionItems.get(operation.nodeId),
          createdNodeHasLayout.get(operation.nodeId) ?? false,
          index,
        );
        validateResolvedBindingValue(operation.binding.target, resolved, index);
        if (isPropertySourceTarget(operation.binding.target)) {
          const themeOverrides = collectNearestTokenThemeOverridesFromNodeLookup(
            (nodeId) => createdNodes.get(nodeId) ?? graph.getNode(nodeId),
            operation.nodeId,
          );
          const targetSnapshot = store.getResolutionSnapshot({
            ...(themeOverrides ? { themeOverrides } : {}),
            tokenThemeProjection: finalTokenThemeProjection,
          });
          const targetValues = new Map(
            [...targetSnapshot.flatContext].map(([path, entry]) => [
              path,
              entry.value,
            ]),
          );
          const targetEnabledPaths = new Set(targetSnapshot.enabledPaths);
          for (const created of createdTokens.values()) {
            const status = targetSnapshot.setStatuses.get(created.setId);
            if (status === 'disabled') continue;
            targetValues.set(created.path, created.definition.value);
            if (status === 'enabled') targetEnabledPaths.add(created.path);
            else targetEnabledPaths.delete(created.path);
          }
          const createdBinding = createdTokens.get(key);
          if (
            (createdBinding !== undefined &&
              targetSnapshot.setStatuses.get(createdBinding.setId) !== 'enabled') ||
            !targetEnabledPaths.has(operation.binding.path) ||
            (createdBinding === undefined &&
              targetSnapshot.flatContext.get(operation.binding.path)?.setId !==
                operation.binding.setId)
          ) {
            throw new CandidateSemanticError(
              "invalid-operation",
              index,
              `Token "${operation.binding.setId}/${operation.binding.path}" is not enabled for the target Theme snapshot`,
            );
          }
          const source = preparePropertySource({
            sceneTarget: { kind: "node", nodeId: operation.nodeId },
            bindingTarget: operation.binding.target,
            authoredSource: `{${operation.binding.path}}`,
            tokenSnapshot: {
              values: targetValues,
              enabledPaths: targetEnabledPaths,
            },
            environment: { baseFontSize: store.getBaseFontSize() },
            currentNode: target,
          });
          if (!source.ok) {
            throw new CandidateSemanticError(
              "invalid-operation",
              index,
              source.error.message,
            );
          }
          preparedBindings.set(index, {
            kind: "property-source",
            source: source.value,
          });
          operationNativeIds.push([operation.nodeId]);
          break;
        }
        // The engine's projection is type-agnostic: a resolved number becomes a
        // `px` dimension literal. `narrowNumber` unwraps that to the same value
        // a `fontWeight` literal would carry, and `canBindToken` (checked
        // above) keeps a fontWeight token off tagged-unit fields — see
        // `candidateFontWeightBinding.test.ts`.
        const literal = resolvedValueToParsedLiteral(resolved);
        if (!literal) {
          throw new CandidateSemanticError(
            "incompatible-target",
            index,
            `Token "${operation.binding.path}" does not resolve to a writable scalar`,
          );
        }
        preparedBindings.set(index, {
          kind: "scalar-token",
          token: structuredClone(token),
          literal: structuredClone(literal),
        });
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "createTokenSet":
        if (
          createdSets.has(operation.set.id) ||
          store.getSet(operation.set.id)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate token set "${operation.set.id}"`,
          );
        }
        createdSets.add(operation.set.id);
        operationNativeIds.push([operation.set.id]);
        break;
      case "setToken": {
        const { setId, path, definition } = operation.token;
        if (!createdSets.has(setId)) {
          const code = resources.tokenSetIds.has(setId)
            ? "frozen-definition"
            : "invalid-reference";
          throw new CandidateSemanticError(
            code,
            index,
            `Token set "${setId}" must be created earlier and cannot be frozen`,
          );
        }
        const key = tokenKey(setId, path);
        if (
          createdPaths.has(key) ||
          availablePaths.has(path) ||
          store.getFlatContext().has(path)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate token path "${path}"`,
          );
        }
        forEachSource(definition.value, (source) => {
          for (const reference of findReferences(source)) {
            if (!availablePaths.has(reference)) {
              throw new CandidateSemanticError(
                "invalid-reference",
                index,
                `Token "${path}" has forward or cyclic reference "${reference}"`,
              );
            }
          }
        });
        if (
          !isResolved(
            resolveTokenValue(
              definition.value,
              definition.type,
              availableTokens,
            ),
          )
        ) {
          throw new CandidateSemanticError(
            "invalid-operation",
            index,
            `Token "${path}" cannot be resolved from earlier definitions`,
          );
        }
        createdPaths.add(key);
        availablePaths.add(path);
        availableTokens.set(path, definition);
        createdTokens.set(key, { setId, path, definition });
        operationNativeIds.push([setId]);
        break;
      }
      case "createThemeGroup":
        if (
          createdCollections.has(operation.themeGroup.id) ||
          store.getTokenThemeGroup(operation.themeGroup.id)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate token collection "${operation.themeGroup.id}"`,
          );
        }
        createdCollections.add(operation.themeGroup.id);
        finalCollectionModeIds.set(operation.themeGroup.id, []);
        operationNativeIds.push([operation.themeGroup.id]);
        break;
      case "addTheme": {
        if (!createdCollections.has(operation.themeGroupId)) {
          const code = resources.themeGroupIds.has(
            operation.themeGroupId,
          )
            ? "frozen-definition"
            : "invalid-reference";
          throw new CandidateSemanticError(
            code,
            index,
            `Token collection "${operation.themeGroupId}" must be created earlier and cannot be frozen`,
          );
        }
        if (
          createdModes.has(operation.theme.id) ||
          store.getTokenTheme(operation.theme.id)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate token mode "${operation.theme.id}"`,
          );
        }
        for (const selected of operation.theme.sets) {
          if (
            !createdSets.has(selected.setId) &&
            !resources.tokenSetIds.has(selected.setId)
          ) {
            throw new CandidateSemanticError(
              "invalid-reference",
              index,
              `Mode references unavailable set "${selected.setId}"`,
            );
          }
        }
        createdModes.add(operation.theme.id);
        finalCollectionModeIds
          .get(operation.themeGroupId)!
          .push(operation.theme.id);
        operationNativeIds.push([operation.theme.id]);
        break;
      }
      case "setActiveTheme":
        if (!createdCollections.has(operation.themeGroupId)) {
          const code = resources.themeGroupIds.has(
            operation.themeGroupId,
          )
            ? "frozen-definition"
            : "invalid-reference";
          throw new CandidateSemanticError(
            code,
            index,
            `Active-mode target collection "${operation.themeGroupId}" must be created earlier`,
          );
        }
        if (
          !createdModes.has(operation.themeId) &&
          !resources.themeIds.has(operation.themeId)
        ) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Active mode "${operation.themeId}" is unavailable`,
          );
        }
        if (
          !finalCollectionModeIds
            .get(operation.themeGroupId)
            ?.includes(operation.themeId)
        ) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Mode "${operation.themeId}" is not in collection "${operation.themeGroupId}"`,
          );
        }
        operationNativeIds.push([operation.themeGroupId]);
        break;
      case "placeCandidateRoot":
        if (!createdNodes.has(operation.nodeId)) {
          throw new CandidatePlacementError(
            "placement-authority-violation",
            `Placement root "${operation.nodeId}" must be declared by the cumulative batch`,
            index,
          );
        }
        operationNativeIds.push([operation.nodeId]);
        break;
      default:
        assertNeverCandidateOperation(operation);
    }
  }

  let placement: ValidationPlan["placement"] = null;
  if (authority.mode === "candidate-place") {
    const boundRootIds = authority.guard.rootBindings.map(
      ({ candidateRootNodeId }) => candidateRootNodeId,
    );
    if (
      rootIds.length !== boundRootIds.length ||
      rootIds.some((rootId, ordinal) => rootId !== boundRootIds[ordinal])
    ) {
      throw new CandidatePlacementError(
        "invalid-root-binding",
        "Cumulative batch roots must exactly equal guarded roots in binding order",
      );
    }
    if (rootIds.length > authority.authorization.maxCreatedRoots) {
      throw new CandidatePlacementError(
        "invalid-root-binding",
        "Cumulative batch root count exceeds the authorized maximum",
      );
    }
    const placementOperations = operations.filter(
      (operation): operation is PlaceCandidateRootOperation =>
        operation.kind === "placeCandidateRoot",
    );
    if (
      hashCandidatePlacementOperations(placementOperations) !==
      authority.guard.placementOperationHash
    ) {
      throw new CandidatePlacementError(
        "placement-authority-violation",
        "Placement operation suffix does not match its guarded hash",
      );
    }
    placement = { authority, operations: placementOperations };
  }

  return {
    operations,
    rootIds,
    operationNativeIds,
    candidateToNativeId,
    finalCollectionModeIds,
    preparedInstances,
    preparedBindings,
    placement,
    introducedBinaryResources: resources.introducedBinaryResources,
  };
}

function failureFrom(cause: unknown): CandidateApplyFailure {
  const diagnostic: CandidateDiagnostic =
    cause instanceof CandidateSemanticError ||
    cause instanceof CandidateAuthorityError ||
    cause instanceof CandidatePlacementError ||
    cause instanceof CandidatePlacementContractError
      ? {
          code: cause.code,
          operationIndex: cause.operationIndex,
          message: cause.message,
        }
      : {
          code: "invalid-operation",
          operationIndex: null,
          message: cause instanceof Error ? cause.message : String(cause),
        };
  return Object.freeze({
    ok: false,
    rootIds: Object.freeze([]),
    operationNativeIds: Object.freeze([]),
    candidateToNativeId: Object.freeze(
      Object.create(null) as Record<string, string>,
    ),
    diagnostics: Object.freeze([Object.freeze(diagnostic)]),
  });
}

function collectFinalCandidateTokenThemeProjection(
  operations: readonly CandidateOperation[],
) {
  const modes = new Map<string, Extract<CandidateOperation, { kind: 'addTheme' }>['theme']>();
  const collections = new Map<
    string,
    Extract<CandidateOperation, { kind: 'createThemeGroup' }>['themeGroup'] & {
      readonly themeIds: readonly string[];
    }
  >();
  const activeModes = new Map<string, string>();
  const additionalSetIds: string[] = [];
  for (const operation of operations) {
    switch (operation.kind) {
      case 'createTokenSet':
        additionalSetIds.push(operation.set.id);
        break;
      case 'createThemeGroup':
        collections.set(operation.themeGroup.id, { ...operation.themeGroup, themeIds: [] });
        break;
      case 'addTheme': {
        modes.set(operation.theme.id, operation.theme);
        const collection = collections.get(operation.themeGroupId);
        if (collection) {
          collections.set(operation.themeGroupId, {
            ...collection,
            themeIds: [...collection.themeIds, operation.theme.id],
          });
        }
        break;
      }
      case 'setActiveTheme':
        activeModes.set(operation.themeGroupId, operation.themeId);
        break;
    }
  }
  return { modes, collections, activeModes, additionalSetIds };
}

function assertNeverCandidateOperation(operation: never): never {
  throw new CandidateSemanticError(
    "invalid-operation",
    null,
    `Unhandled candidate operation kind: ${String(operation)}`,
  );
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const current = map.get(key);
  if (current !== undefined) return current;
  const next = create();
  map.set(key, next);
  return next;
}
