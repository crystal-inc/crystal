import {
  applyListKindToYFragment,
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  buildTextDocFragment,
  canAcceptChild,
  canAcceptChildInGraph,
  canNodeTypeCarryComponent,
  textFragmentToPmJson,
  type BaseNode,
  type NodeComponents,
} from "@repo/engine/nodes";
import {
  canBindVariable,
  findReferences,
  forEachSource,
  isResolved,
  resolveVariableValue,
  resolvedValueToParsedLiteral,
  writeResolvedValue,
  writeValueSourceEntry,
  type BindingTarget,
  type ParsedLiteral,
  type Variable,
} from "@repo/engine/variables";
import {
  decodeNativeSceneResourceBundle,
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  hashNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
  type NativeSceneResourceBundleV1,
  type NativeSceneSnapshotV1,
} from "@repo/engine/serialization";
import { AtomicError } from "../../atomic";
import {
  isCanonicalWorkspaceActionRunnerFor,
  WorkspaceActionRunner,
} from "../../mutations/WorkspaceActionRunner";
import { validateNativeSnapshotResourceClosure } from "../../snapshots/createWorkspaceFromNativeSnapshot";
import { resourceShapeFromSet } from "../../snapshots/variableSetResourceShape";
import { WorkspaceDoc } from "../../doc/WorkspaceDoc";
import type { WorkspacePage } from "../../doc/WorkspacePage";
import {
  parseCandidateOperationBodies,
  readCandidateOperationEntries,
  readCandidateOperationEnvelopes,
  type CandidateCollectionItem,
  type CandidateCollectionItemPatch,
  type CandidateNodeInput,
  type CandidateOperation,
  type CandidateOperationEnvelope,
  type CandidateTextDocument,
  type CandidateTextMark,
  type CandidateTextRange,
} from "./candidateOperation";
import {
  buildCandidateInstanceNode,
  createCandidateInstance,
  type PreparedCandidateInstance,
} from "./createCandidateInstance";
import { buildCandidateNode } from "./buildCandidateNode";
import {
  assertAuthority,
  CandidateAuthorityError,
  isTouchableNodeId,
  mutableRegionOfAuthority,
  parseCandidateAuthority,
  type CandidateAuthorityV1,
} from "./candidateAuthority";
import { assertPatchPreconditions } from "./patchPreconditions";
import {
  hashCandidateSourceMapProjection,
  snapshotCandidateSourceMap,
} from "./candidateSourceMap";
import {
  assertAndApplyCandidateRootPlacement,
  assertCandidatePlacementPlan,
  assertCandidatePlacementTarget,
  CandidatePlacementError,
  type CandidatePlacementFailureCode,
} from "./candidatePlacementExecution";
import {
  CandidatePlacementContractError,
  type PlaceCandidateRootOperation,
} from "./candidatePlacementContracts";
import { hashCandidatePlacementOperations } from "./candidatePlacementFingerprints";

export interface CandidateImmutableResourceContext {
  readonly snapshot: NativeSceneSnapshotV1;
  readonly snapshotHash: string;
  readonly resources: NativeSceneResourceBundleV1;
  readonly resourceBundleHash: string;
}

export interface CreateCandidateImmutableResourceContextInput {
  readonly snapshot: unknown;
  readonly resources: unknown;
}

export function createCandidateImmutableResourceContext(
  input: CreateCandidateImmutableResourceContextInput,
): CandidateImmutableResourceContext {
  const snapshot = parseNativeSceneSnapshot(input.snapshot);
  const resources = decodeNativeSceneResourceBundle(input.resources);
  const decodedGraph = decodeNativeSceneSnapshot(snapshot);
  try {
    validateNativeSnapshotResourceClosure(decodedGraph, resources);
  } finally {
    decodedGraph.destroy();
  }
  return Object.freeze({
    snapshot,
    snapshotHash: hashNativeSceneSnapshot(snapshot),
    resources,
    resourceBundleHash: hashNativeSceneResourceBundle(resources),
  });
}

export interface ApplyCandidateOperationsInput {
  readonly workspace: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly operations: unknown;
  readonly resources: CandidateImmutableResourceContext;
  /**
   * Which of the executor's closed authority modes this batch runs under
   * (§16.1:2855-2866). Untrusted input — parsed by `parseCandidateAuthority`.
   * Omitted means `candidate-create`.
   */
  readonly authority?: unknown;
  /** Stable logical identity required only for top-level candidate-place. */
  readonly logicalPageId?: string;
  /**
   * The parent candidate's source map, required only when the authority carries
   * `source-map` preconditions. F0 supplies this from a fixture; the §10.6
   * compiler contract supplies it in F1.
   */
  readonly parentSourceMap?: ReadonlyMap<string, readonly string[]>;
  /**
   * Action runner that owns the commit. Optional: a caller already running
   * workspace actions passes its own so candidate commits share that owner's
   * origin stream; otherwise the executor uses a private one.
   */
  readonly runner?: WorkspaceActionRunner;
}

export interface CandidateDiagnostic {
  readonly code:
    | "invalid-operation"
    | "invalid-reference"
    | "frozen-definition"
    | "duplicate-id"
    | "incompatible-target"
    | "authority-violation"
    | "apply-failed"
    | CandidatePlacementFailureCode;
  readonly operationIndex: number | null;
  readonly message: string;
}

export interface CandidateApplySuccess {
  readonly ok: true;
  readonly rootIds: readonly string[];
  readonly operationNativeIds: readonly (readonly string[])[];
  readonly candidateToNativeId: Readonly<Record<string, string>>;
  readonly diagnostics: readonly CandidateDiagnostic[];
}

export interface CandidateApplyFailure {
  readonly ok: false;
  readonly rootIds: readonly string[];
  readonly operationNativeIds: readonly (readonly string[])[];
  readonly candidateToNativeId: Readonly<Record<string, string>>;
  readonly diagnostics: readonly CandidateDiagnostic[];
}

export type CandidateApplyResult =
  | CandidateApplySuccess
  | CandidateApplyFailure;

interface ValidationPlan {
  readonly operations: readonly CandidateOperation[];
  readonly rootIds: readonly string[];
  readonly operationNativeIds: readonly (readonly string[])[];
  readonly candidateToNativeId: Readonly<Record<string, string>>;
  readonly finalCollectionModeIds: ReadonlyMap<string, readonly string[]>;
  readonly preparedInstances: ReadonlyMap<number, PreparedCandidateInstance>;
  readonly preparedBindings: ReadonlyMap<number, PreparedCandidateBinding>;
  readonly placement: {
    readonly authority: Extract<
      CandidateAuthorityV1,
      { mode: "candidate-place" }
    >;
    readonly operations: readonly PlaceCandidateRootOperation[];
  } | null;
}

interface PreparedCandidateBinding {
  readonly variable: Variable;
  readonly literal: ParsedLiteral;
}

/** @internal Test-only observation points retained for executor parity tests. */
export interface CandidateExecutionTestSeam {
  readonly onDryRunWorkspaceCreated?: (workspace: WorkspaceDoc) => void;
  readonly afterDryRunOperationApplied?: (operationIndex: number) => void;
  readonly beforeTargetCommit?: () => void | Promise<void>;
  readonly afterTargetOperationApplied?: (operationIndex: number) => void;
}

export interface PreparedCandidateOperationExecution {
  readonly kind: "prepared-candidate-operation-execution";
}

export interface ExecutePreparedCandidateOperationsOptions {
  /** Runs synchronously after fresh validation and before the first write. */
  readonly beforeExecute?: () => void;
  readonly afterOperationApplied?: (operationIndex: number) => void;
}

const PREPARED_EXECUTIONS = new WeakMap<
  PreparedCandidateOperationExecution,
  ApplyCandidateOperationsInput
>();

class CandidateSemanticError extends Error {
  readonly code: CandidateDiagnostic["code"];
  readonly operationIndex: number | null;

  constructor(
    code: CandidateDiagnostic["code"],
    operationIndex: number | null,
    message: string,
  ) {
    super(message);
    this.name = "CandidateSemanticError";
    this.code = code;
    this.operationIndex = operationIndex;
  }
}

export async function applyCandidateOperations(
  input: ApplyCandidateOperationsInput,
  testSeam?: CandidateExecutionTestSeam,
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
  executePlan(
    input.workspace,
    input.page,
    plan,
    options.afterOperationApplied,
  );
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
  });
  const graph = input.page.sceneGraph;
  const store = input.workspace.variableStore;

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

  const createdNodes = new Map<string, BaseNode>();
  const createdNodeHasLayout = new Map<string, boolean>();
  const createdSets = new Set<string>();
  const createdPaths = new Set<string>();
  const availablePaths = new Set(
    resources.variablePaths.map(({ path }) => path),
  );
  const availableVariables = new Map<string, Variable>();
  const createdVariables = new Map<string, Variable>();
  for (const { setId, path } of resources.variablePaths) {
    const variable = resources.variablesByKey.get(variableKey(setId, path))!;
    if (availableVariables.has(path)) {
      throw new CandidateSemanticError(
        "duplicate-id",
        null,
        `Immutable variable path "${path}" is ambiguous across resource sets`,
      );
    }
    availableVariables.set(path, variable);
  }
  const createdCollections = new Set<string>();
  const createdModes = new Set<string>();
  const collectionItems = new Map<
    string,
    Map<string, "fills" | "strokes" | "effects">
  >();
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
    createdNodeHasLayout.set(node.id, node.components.children?.layout != null);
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
    const existing = graph.getNode(nodeId);
    if (!existing) {
      throw new CandidateSemanticError(
        "invalid-reference",
        index,
        `Authorized mutable node "${nodeId}" does not exist in the target graph`,
      );
    }
    hydrateGraphTargetState(existing, index);
    return existing;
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
          operation.node.components.children?.layout != null,
        );
        candidateToNativeId[id] = id;
        if (parentId === null) rootIds.push(id);
        for (const collection of ["fills", "strokes", "effects"] as const) {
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
            operation.patch.value.layout != null,
          );
        }
        if (operation.patch.component === "image") {
          requireAuthorizedImage(operation.patch.value.src, resources, index);
        }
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
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "updateCollectionItem": {
        resolveTargetNode(operation.nodeId, index);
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
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "removeCollectionItem": {
        resolveTargetNode(operation.nodeId, index);
        const byId = collectionItems.get(operation.nodeId);
        if (!byId?.delete(operation.itemId)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Unknown collection item "${operation.itemId}"`,
          );
        }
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
        if (operation.mark.variableRef !== null) {
          const variable = availableVariables.get(operation.mark.variableRef);
          if (!availablePaths.has(operation.mark.variableRef) || !variable) {
            throw new CandidateSemanticError(
              "invalid-reference",
              index,
              `Text mark variable "${operation.mark.variableRef}" is not authorized`,
            );
          }
          if (!canBindVariableToTextMark(variable, operation.mark)) {
            throw new CandidateSemanticError(
              "incompatible-target",
              index,
              `Variable "${operation.mark.variableRef}" is incompatible with ${operation.mark.type}`,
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
          activeVariantId: variant.id,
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
      case "applyVariable": {
        const target = resolveTargetNode(operation.nodeId, index);
        const key = variableKey(
          operation.binding.setId,
          operation.binding.path,
        );
        if (!createdPaths.has(key) && !resources.variablePathKeys.has(key)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Variable "${operation.binding.setId}/${operation.binding.path}" is not available`,
          );
        }
        const variable =
          createdVariables.get(key) ??
          (resources.variablePathKeys.has(key)
            ? resources.variablesByKey.get(key)
            : undefined);
        if (!variable) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Immutable variable "${operation.binding.setId}/${operation.binding.path}" does not exist`,
          );
        }
        // Resolution is total and tagged: anything but `Resolved` (Missing /
        // Conflict / Cycle / Invalid) means the candidate's binding cannot be
        // honoured from the authorized resources.
        const resolution = resolveVariableValue(
          variable.value,
          variable.type,
          availableVariables,
        );
        if (!isResolved(resolution)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Variable "${operation.binding.path}" cannot be resolved from authorized resources (${resolution.kind})`,
          );
        }
        const resolved = resolution.value;
        if (!canBindVariable(variable, operation.binding.target)) {
          throw new CandidateSemanticError(
            "incompatible-target",
            index,
            `Variable "${operation.binding.path}" is incompatible with its binding target`,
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
        // The engine's projection is type-agnostic: a resolved number becomes a
        // `px` dimension literal. `narrowNumber` unwraps that to the same value
        // a `fontWeight` literal would carry, and `canBindVariable` (checked
        // above) keeps a fontWeight variable off tagged-unit fields — see
        // `candidateFontWeightBinding.test.ts`.
        const literal = resolvedValueToParsedLiteral(resolved);
        if (!literal) {
          throw new CandidateSemanticError(
            "incompatible-target",
            index,
            `Variable "${operation.binding.path}" does not resolve to a writable scalar`,
          );
        }
        preparedBindings.set(index, {
          variable: structuredClone(variable),
          literal: structuredClone(literal),
        });
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "createVariableSet":
        if (
          createdSets.has(operation.set.id) ||
          store.getSet(operation.set.id)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate variable set "${operation.set.id}"`,
          );
        }
        createdSets.add(operation.set.id);
        operationNativeIds.push([operation.set.id]);
        break;
      case "setVariable": {
        const { setId, path, definition } = operation.variable;
        if (!createdSets.has(setId)) {
          const code = resources.variableSetIds.has(setId)
            ? "frozen-definition"
            : "invalid-reference";
          throw new CandidateSemanticError(
            code,
            index,
            `Variable set "${setId}" must be created earlier and cannot be frozen`,
          );
        }
        const key = variableKey(setId, path);
        if (
          createdPaths.has(key) ||
          availablePaths.has(path) ||
          store.getFlatContext().has(path)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate variable path "${path}"`,
          );
        }
        forEachSource(definition.value, (source) => {
          for (const reference of findReferences(source)) {
            if (!availablePaths.has(reference)) {
              throw new CandidateSemanticError(
                "invalid-reference",
                index,
                `Variable "${path}" has forward or cyclic reference "${reference}"`,
              );
            }
          }
        });
        if (
          !isResolved(
            resolveVariableValue(
              definition.value,
              definition.type,
              availableVariables,
            ),
          )
        ) {
          throw new CandidateSemanticError(
            "invalid-operation",
            index,
            `Variable "${path}" cannot be resolved from earlier definitions`,
          );
        }
        createdPaths.add(key);
        availablePaths.add(path);
        availableVariables.set(path, definition);
        createdVariables.set(key, definition);
        operationNativeIds.push([setId]);
        break;
      }
      case "createVariableCollection":
        if (
          createdCollections.has(operation.collection.id) ||
          store.getVariableCollection(operation.collection.id)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate variable collection "${operation.collection.id}"`,
          );
        }
        createdCollections.add(operation.collection.id);
        finalCollectionModeIds.set(operation.collection.id, []);
        operationNativeIds.push([operation.collection.id]);
        break;
      case "addVariableMode": {
        if (!createdCollections.has(operation.collectionId)) {
          const code = resources.variableCollectionIds.has(
            operation.collectionId,
          )
            ? "frozen-definition"
            : "invalid-reference";
          throw new CandidateSemanticError(
            code,
            index,
            `Variable collection "${operation.collectionId}" must be created earlier and cannot be frozen`,
          );
        }
        if (
          createdModes.has(operation.mode.id) ||
          store.getVariableMode(operation.mode.id)
        ) {
          throw new CandidateSemanticError(
            "duplicate-id",
            index,
            `Duplicate variable mode "${operation.mode.id}"`,
          );
        }
        for (const selected of operation.mode.selectedSets) {
          if (
            !createdSets.has(selected.setId) &&
            !resources.variableSetIds.has(selected.setId)
          ) {
            throw new CandidateSemanticError(
              "invalid-reference",
              index,
              `Mode references unavailable set "${selected.setId}"`,
            );
          }
        }
        createdModes.add(operation.mode.id);
        finalCollectionModeIds
          .get(operation.collectionId)!
          .push(operation.mode.id);
        operationNativeIds.push([operation.mode.id]);
        break;
      }
      case "setActiveVariableMode":
        if (!createdCollections.has(operation.collectionId)) {
          const code = resources.variableCollectionIds.has(
            operation.collectionId,
          )
            ? "frozen-definition"
            : "invalid-reference";
          throw new CandidateSemanticError(
            code,
            index,
            `Active-mode target collection "${operation.collectionId}" must be created earlier`,
          );
        }
        if (
          !createdModes.has(operation.modeId) &&
          !resources.variableModeIds.has(operation.modeId)
        ) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Active mode "${operation.modeId}" is unavailable`,
          );
        }
        if (
          !finalCollectionModeIds
            .get(operation.collectionId)
            ?.includes(operation.modeId)
        ) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Mode "${operation.modeId}" is not in collection "${operation.collectionId}"`,
          );
        }
        operationNativeIds.push([operation.collectionId]);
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
  };
}

function executePlan(
  workspace: WorkspaceDoc,
  page: WorkspacePage,
  plan: ValidationPlan,
  afterOperationApplied?: (operationIndex: number) => void,
): void {
  const graph = page.sceneGraph;
  let placementOrdinal = 0;
  for (const [operationIndex, operation] of plan.operations.entries()) {
    switch (operation.kind) {
      case "insertNode": {
        const node = buildCandidateNode(operation.node);
        graph.addNode(node, node.parentId);
        break;
      }
      case "updateComponent": {
        const { component, value } = operation.patch;
        graph.updateComponent(operation.nodeId, component, value as never);
        break;
      }
      case "insertCollectionItem":
        graph.insertCollectionItem(
          operation.nodeId,
          operation.item.collection,
          structuredClone(operation.item.value) as never,
        );
        break;
      case "updateCollectionItem": {
        const index = graph.findCollectionItemIndex(
          operation.nodeId,
          operation.patch.collection,
          operation.itemId,
        );
        if (index < 0)
          throw new Error(`Collection item "${operation.itemId}" disappeared`);
        graph.updateCollectionItem(
          operation.nodeId,
          operation.patch.collection,
          index,
          structuredClone(operation.patch.value) as never,
        );
        break;
      }
      case "removeCollectionItem": {
        const located = locateCollectionItem(
          graph,
          operation.nodeId,
          operation.itemId,
        );
        if (!located)
          throw new Error(`Collection item "${operation.itemId}" disappeared`);
        graph.removeCollectionItem(
          operation.nodeId,
          located.collection,
          located.index,
        );
        break;
      }
      case "setTextContent": {
        const node = graph.getNode(operation.nodeId);
        if (!node?.components.text) {
          throw new Error(`Text node "${operation.nodeId}" disappeared`);
        }
        const fragment = buildTextDocFragment(
          operation.document.paragraphs.map(({ text }) => ({
            runs: text.length > 0 ? [{ text, marks: [] }] : [],
          })),
        );
        graph.updateComponent(operation.nodeId, "text", { doc: fragment });
        break;
      }
      case "applyTextMark": {
        const fragment = graph.getNode(operation.nodeId)!.components.text!.doc;
        applyMarkToYFragment(
          fragment,
          operation.mark.type,
          operation.mark.value,
          {
            range: resolveTextRange(fragment, operation.range),
            variableRef: operation.mark.variableRef,
          },
        );
        break;
      }
      case "applyParagraphAttr": {
        const fragment = graph.getNode(operation.nodeId)!.components.text!.doc;
        applyParagraphAttrToYFragment(
          fragment,
          operation.attr.type,
          operation.attr.value,
          {
            range: resolveParagraphRange(fragment, operation.paragraphId),
          },
        );
        break;
      }
      case "applyListKind": {
        const fragment = graph.getNode(operation.nodeId)!.components.text!.doc;
        const ranges = operation.paragraphIds.map((id) =>
          resolveParagraphRange(fragment, id),
        );
        const range = {
          from: Math.min(...ranges.map(({ from }) => from)),
          to: Math.max(...ranges.map(({ to }) => to)),
        };
        applyListKindToYFragment(fragment, operation.listKind, { range });
        break;
      }
      case "createInstance": {
        createCandidateInstance(
          graph,
          plan.preparedInstances.get(operationIndex)!,
        );
        break;
      }
      case "applyVariable": {
        const prepared = plan.preparedBindings.get(operationIndex)!;
        const variable = prepared.variable;
        if (!canBindVariable(variable, operation.binding.target)) {
          throw new Error(
            `Variable "${operation.binding.path}" is incompatible with target`,
          );
        }
        const source = `{${operation.binding.path}}`;
        writeValueSourceEntry(graph, operation.nodeId, {
          target: operation.binding.target,
          source,
        });
        writeResolvedValue(
          graph,
          operation.nodeId,
          operation.binding.target,
          prepared.literal,
          workspace.variableStore.getBaseFontSize(),
          operation.binding.path,
        );
        break;
      }
      case "createVariableSet":
        workspace.variableStore.addSet({ ...operation.set, variables: {} });
        break;
      case "setVariable": {
        // A candidate names variables by path; the store is identity-keyed, so
        // every candidate-authored variable gets a fresh allocated id. The
        // validation pass already proved the path is free, so a write failure
        // here is a store-level invariant breach, not a candidate error.
        const [variableId] =
          workspace.variableStore.allocateVariableIdentities(1);
        const result = workspace.variableStore.setVariable(
          operation.variable.setId,
          variableId!,
          {
            ...structuredClone(operation.variable.definition),
            path: operation.variable.path,
          },
        );
        if (!result.ok) {
          throw new Error(
            `Candidate variable "${operation.variable.path}" was rejected by the store: ${result.reason}`,
          );
        }
        break;
      }
      case "createVariableCollection":
        workspace.variableStore.addVariableCollection({
          ...operation.collection,
          modeIds: [
            ...(plan.finalCollectionModeIds.get(operation.collection.id) ?? []),
          ],
        });
        break;
      case "addVariableMode":
        workspace.variableStore.addVariableMode(
          structuredClone(operation.mode),
        );
        break;
      case "setActiveVariableMode":
        workspace.variableStore.setActiveVariableMode(
          operation.collectionId,
          operation.modeId,
        );
        break;
      case "placeCandidateRoot": {
        const placement = plan.placement;
        if (!placement) {
          throw new CandidatePlacementError(
            "placement-authority-violation",
            "Placement operation has no prepared candidate-place authority",
            operationIndex,
          );
        }
        if (placementOrdinal === 0) {
          assertCandidatePlacementPlan({
            graph,
            operations: placement.operations,
            authority: placement.authority,
          });
        }
        assertAndApplyCandidateRootPlacement({
          graph,
          operation,
          authority: placement.authority,
          expectedOrdinal: placementOrdinal,
        });
        placementOrdinal += 1;
        break;
      }
      default:
        assertNeverCandidateOperation(operation);
    }
    afterOperationApplied?.(operationIndex);
  }
}

async function verifyPlanOnIsolatedClone(
  input: ApplyCandidateOperationsInput,
  plan: ValidationPlan,
  testSeam: CandidateExecutionTestSeam | undefined,
): Promise<void> {
  const workspace = await WorkspaceDoc.createEphemeral({
    workspaceId: `candidate-dry-run-${crypto.randomUUID()}`,
    workspaceName: "Candidate dry run",
  });
  const page = workspace.getPages()[0]!;
  try {
    testSeam?.onDryRunWorkspaceCreated?.(workspace);
    await workspace.ephemeral(() => {
      cloneCandidateTarget(input.workspace, input.page, workspace, page);
      executePlan(workspace, page, plan, testSeam?.afterDryRunOperationApplied);
    });
  } finally {
    await workspace.destroy();
  }
}

function cloneCandidateTarget(
  sourceWorkspace: WorkspaceDoc,
  sourcePage: WorkspacePage,
  targetWorkspace: WorkspaceDoc,
  targetPage: WorkspacePage,
): void {
  for (const setId of targetWorkspace.variableStore.getSets().keys()) {
    targetWorkspace.variableStore.removeSet(setId);
  }

  const sourceGraph = sourcePage.sceneGraph;
  const targetGraph = targetPage.sceneGraph;
  const cloneSubtree = (nodeId: string): void => {
    const node = sourceGraph.getNode(nodeId);
    if (!node) throw new Error(`Dry-run source node "${nodeId}" disappeared`);
    targetGraph.addNode(node, node.parentId);
    for (const childId of sourceGraph.getChildIds(nodeId))
      cloneSubtree(childId);
  };
  for (const rootId of sourceGraph.getRootIds()) cloneSubtree(rootId);

  for (const set of sourceWorkspace.variableStore.getSets().values()) {
    // A materialized set holds its variables in an id-keyed Map; `addSet`
    // takes the same id-keyed shape as a plain record, so the clone preserves
    // every variable identity rather than reallocating one per dry run.
    const result = targetWorkspace.variableStore.addSet({
      id: set.id,
      name: set.name,
      variables: Object.fromEntries(
        [...set.variables].map(([variableId, variable]) => [
          variableId,
          structuredClone(variable),
        ]),
      ),
    });
    if (!result.ok) {
      throw new Error(
        `Dry-run clone rejected variable set "${set.id}": ${result.reason}`,
      );
    }
  }
  for (const mode of sourceWorkspace.variableStore
    .getVariableModes()
    .values()) {
    targetWorkspace.variableStore.addVariableMode(structuredClone(mode));
  }
  for (const collection of sourceWorkspace.variableStore
    .getVariableCollections()
    .values()) {
    targetWorkspace.variableStore.addVariableCollection(
      structuredClone(collection),
    );
  }
  for (const [
    collectionId,
    modeId,
  ] of sourceWorkspace.variableStore.getActiveVariableModes()) {
    targetWorkspace.variableStore.setActiveVariableMode(collectionId, modeId);
  }
  targetWorkspace.variableStore.setBaseFontSize(
    sourceWorkspace.variableStore.getBaseFontSize(),
  );
}

interface ValidatedImmutableContext {
  readonly nodeIds: ReadonlySet<string>;
  readonly nodesById: ReadonlyMap<
    string,
    NativeSceneSnapshotV1["nodes"][number]
  >;
  readonly variableSetIds: ReadonlySet<string>;
  readonly variablePaths: readonly {
    readonly setId: string;
    readonly path: string;
  }[];
  readonly variablePathKeys: ReadonlySet<string>;
  readonly variablesByKey: ReadonlyMap<string, Variable>;
  readonly variableCollectionIds: ReadonlySet<string>;
  readonly variableModeIds: ReadonlySet<string>;
  readonly fontFamilies: ReadonlySet<string>;
  readonly imageIds: ReadonlySet<string>;
}

function validateImmutableContext(
  input: ApplyCandidateOperationsInput,
  options: { readonly requireLiveSnapshotMatch: boolean },
): ValidatedImmutableContext {
  if (
    !input.resources ||
    typeof input.resources !== "object" ||
    Array.isArray(input.resources)
  ) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      "resources must be an object",
    );
  }
  const resourceKeys = Object.keys(input.resources);
  const expectedResourceKeys = [
    "snapshot",
    "snapshotHash",
    "resources",
    "resourceBundleHash",
  ];
  if (
    resourceKeys.length !== expectedResourceKeys.length ||
    expectedResourceKeys.some((key) => !resourceKeys.includes(key))
  ) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      "resources must contain exactly snapshot, snapshotHash, resources, and resourceBundleHash",
    );
  }
  const graph = input.page.sceneGraph;
  const store = input.workspace.variableStore;
  let snapshot: NativeSceneSnapshotV1;
  let resources: NativeSceneResourceBundleV1;
  try {
    snapshot = parseNativeSceneSnapshot(input.resources.snapshot);
    resources = decodeNativeSceneResourceBundle(input.resources.resources);
  } catch (cause) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      cause instanceof Error ? cause.message : String(cause),
    );
  }
  if (input.resources.snapshotHash !== hashNativeSceneSnapshot(snapshot)) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      "Immutable snapshot hash mismatch",
    );
  }
  if (
    input.resources.resourceBundleHash !==
    hashNativeSceneResourceBundle(resources)
  ) {
    throw new CandidateSemanticError(
      "invalid-operation",
      null,
      "Immutable resource bundle hash mismatch",
    );
  }

  const nodeIds = new Set(snapshot.nodes.map(({ id }) => id));
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  if (options.requireLiveSnapshotMatch && snapshot.rootIds.length > 0) {
    let actual: NativeSceneSnapshotV1;
    try {
      actual = encodeNativeSceneSnapshot(graph, snapshot.rootIds);
    } catch (cause) {
      throw new CandidateSemanticError(
        "invalid-reference",
        null,
        cause instanceof Error ? cause.message : String(cause),
      );
    }
    if (hashNativeSceneSnapshot(actual) !== input.resources.snapshotHash) {
      throw new CandidateSemanticError(
        "frozen-definition",
        null,
        "Workspace component definitions do not match the immutable snapshot",
      );
    }
  }

  const variableSetIds = new Set(resources.variableSets.map(({ id }) => id));
  const variableCollectionIds = new Set(
    resources.variableCollections.map(({ id }) => id),
  );
  const variableModeIds = new Set(resources.variableModes.map(({ id }) => id));
  const variablePaths: { setId: string; path: string }[] = [];
  const variablePathKeys = new Set<string>();
  const variablesByKey = new Map<string, Variable>();
  for (const set of resources.variableSets) {
    const actual = store.getSet(set.id);
    if (!actual) {
      throw new CandidateSemanticError(
        "invalid-reference",
        null,
        `Immutable variable set "${set.id}" does not exist`,
      );
    }
    // The bundle's hash covers the PORTABLE set (path-keyed, identity-free);
    // the store holds the identity-keyed one. Project before hashing, or every
    // authorized set would read as "changed".
    if (
      hashNativeSceneResourceEntry(
        "variable-set",
        omitUndefined(resourceShapeFromSet(actual)),
      ) !== set.contentHash
    ) {
      throw new CandidateSemanticError(
        "frozen-definition",
        null,
        `Immutable variable set "${set.id}" has changed`,
      );
    }
    for (const [path, definition] of Object.entries(set.variables)) {
      const key = variableKey(set.id, path);
      variablePathKeys.add(key);
      variablePaths.push({ setId: set.id, path });
      variablesByKey.set(key, structuredClone(definition) as Variable);
    }
  }
  for (const mode of resources.variableModes) {
    const actual = store.getVariableMode(mode.id);
    if (
      !actual ||
      hashNativeSceneResourceEntry("variable-mode", omitUndefined(actual)) !==
        mode.contentHash
    ) {
      throw new CandidateSemanticError(
        "frozen-definition",
        null,
        `Immutable variable mode "${mode.id}" is missing or changed`,
      );
    }
  }
  for (const collection of resources.variableCollections) {
    const actual = store.getVariableCollection(collection.id);
    if (
      !actual ||
      hashNativeSceneResourceEntry(
        "variable-collection",
        omitUndefined(actual),
      ) !== collection.contentHash
    ) {
      throw new CandidateSemanticError(
        "frozen-definition",
        null,
        `Immutable variable collection "${collection.id}" is missing or changed`,
      );
    }
  }
  for (const active of resources.activeVariableModes) {
    if (
      store.getActiveVariableModes().get(active.collectionId) !== active.modeId
    ) {
      throw new CandidateSemanticError(
        "frozen-definition",
        null,
        `Immutable active mode for "${active.collectionId}" has changed`,
      );
    }
  }
  for (const font of resources.fonts) {
    if (!bytesEqual(input.workspace.getFont(font.id), font.bytes)) {
      throw new CandidateSemanticError(
        "frozen-definition",
        null,
        `Immutable font "${font.id}" is missing or changed`,
      );
    }
  }
  for (const image of resources.images) {
    if (!bytesEqual(input.workspace.getImage(image.id), image.bytes)) {
      throw new CandidateSemanticError(
        "frozen-definition",
        null,
        `Immutable image "${image.id}" is missing or changed`,
      );
    }
  }
  return {
    nodeIds,
    nodesById,
    variableSetIds,
    variablePaths,
    variablePathKeys,
    variablesByKey,
    variableCollectionIds,
    variableModeIds,
    fontFamilies: new Set(resources.fonts.map(({ family }) => family)),
    imageIds: new Set(resources.images.map(({ id }) => id)),
  };
}

function validateNodeResourceReferences(
  node: CandidateNodeInput,
  resources: ValidatedImmutableContext,
  operationIndex: number,
): void {
  if (node.components.image) {
    requireAuthorizedImage(
      node.components.image.src,
      resources,
      operationIndex,
    );
  }
  for (const fill of node.components.fills?.fills ?? []) {
    validateCollectionResourceReference(fill, resources, operationIndex);
  }
  for (const stroke of node.components.strokes?.strokes ?? []) {
    validateCollectionResourceReference(stroke, resources, operationIndex);
  }
}

function canBindVariableToTextMark(
  variable: Variable,
  mark: CandidateTextMark,
): boolean {
  switch (mark.type) {
    case "fontSize":
    case "fontFamily":
    case "fontWeight":
    case "lineHeight":
    case "letterSpacing":
    case "textCase":
    case "textDecoration":
      return canBindVariable(variable, { kind: "text", field: mark.type });
    case "color":
    case "textDecorationColor":
      return variable.type === "color";
    case "fontStyle":
    case "textDecorationStyle":
    case "hyperlink":
      return variable.type === "string";
    case "textDecorationOffset":
    case "textDecorationThickness":
      return variable.type === "number";
    case "textDecorationSkipInk":
      return variable.type === "boolean";
  }
}

function validateCollectionResourceReference(
  value:
    | CandidateCollectionItem["value"]
    | CandidateCollectionItemPatch["value"],
  resources: ValidatedImmutableContext,
  operationIndex: number,
): void {
  if ("paint" in value && value.paint.type === "image") {
    requireAuthorizedImage(value.paint.imageHash, resources, operationIndex);
  }
}

function requireAuthorizedImage(
  id: string,
  resources: ValidatedImmutableContext,
  operationIndex: number,
): void {
  if (!resources.imageIds.has(id)) {
    throw new CandidateSemanticError(
      "invalid-reference",
      operationIndex,
      `Image "${id}" is not an authorized immutable resource`,
    );
  }
}

function bytesEqual(
  actual: Uint8Array | null,
  expected: readonly number[],
): boolean {
  return (
    actual !== null &&
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  );
}

function omitUndefined<T extends object>(value: T): object;
function omitUndefined(value: unknown): unknown;
function omitUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitUndefined);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .map(([key, child]) => [key, omitUndefined(child)]),
  );
}

/**
 * May a node of `type` carry `component` at all? Delegated to the engine's
 * per-component `allowedNodeTypes` declaration — the candidate path must not
 * keep its own copy of which shape models which component. Without this gate a
 * candidate could give a text node a `children` component (and with it
 * auto-layout, which the layout system would then resolve for a leaf), or put
 * `points` / `image` / `path` on a shape that has no such geometry.
 */
function requireComponentSupport(
  type: BaseNode["type"],
  component: keyof NodeComponents,
  index: number,
): void {
  if (!canNodeTypeCarryComponent(type, component)) {
    throw new CandidateSemanticError(
      "incompatible-target",
      index,
      `A ${type} node cannot carry the "${component}" component`,
    );
  }
}

function undeclaredTargetError(
  nodeId: string,
  index: number,
  resources: Pick<ValidatedImmutableContext, "nodeIds">,
): CandidateSemanticError {
  return resources.nodeIds.has(nodeId)
    ? new CandidateSemanticError(
        "frozen-definition",
        index,
        `Operation cannot mutate frozen node "${nodeId}"`,
      )
    : new CandidateSemanticError(
        "invalid-reference",
        index,
        `Mutation target "${nodeId}" must be created earlier in the batch`,
      );
}

/**
 * The cheap pass: node declaration / reference structure only, read from the
 * shallow envelopes. It rejects the batches whose shape can never be legal
 * (duplicate declaration, forward or undeclared reference) BEFORE any operation
 * body is parsed, so a 10k-entry batch cannot force 10k `Y.Doc` builds or
 * snapshot parses on the commit thread just to be rejected at entry 0.
 *
 * The full pass re-checks all of this against its richer state; this is a
 * cost gate, not a replacement. An envelope whose id is not a usable string is
 * SKIPPED, not fatal, so the remaining entries are still checked here. That is
 * a deliberate trade, not a free win: a later entry's cheap-pass error can now
 * preempt the body parse, and with it the canonical message the body parse
 * would have produced for the malformed field. Continuing to validate is worth
 * more than one specific message about a batch that is refused either way.
 */
/** Kinds that mutate an existing node and therefore must name a declared one. */
const NODE_TARGETING_CANDIDATE_KINDS: ReadonlySet<CandidateOperation["kind"]> =
  new Set([
    "updateComponent",
    "insertCollectionItem",
    "updateCollectionItem",
    "removeCollectionItem",
    "setTextContent",
    "applyTextMark",
    "applyParagraphAttr",
    "applyListKind",
    "applyVariable",
  ]);

function assertCandidateReferenceOrder(
  envelopes: readonly CandidateOperationEnvelope[],
  graph: WorkspacePage["sceneGraph"],
  resources: Pick<ValidatedImmutableContext, "nodeIds">,
  authority: CandidateAuthorityV1,
): void {
  const declared = new Set<string>();
  // A patch batch legitimately references base nodes it did not declare — the
  // mutable region its authority grants it. Both the region and the
  // "may this batch touch it" predicate come from `candidateAuthority`, the
  // module that ENFORCES them, so this pass cannot drift into being the
  // stricter gate when a new authority mode widens either one.
  const mutable = mutableRegionOfAuthority(authority);
  const resolvable = (id: string): boolean =>
    isTouchableNodeId(id, declared, mutable);

  for (const envelope of envelopes) {
    const { index } = envelope;
    if (envelope.kind === "insertNode" || envelope.kind === "createInstance") {
      // `continue`, not `return`: an unusable id is rejected by body parsing, but
      // this check must not stop validating every LATER entry because of it.
      if (envelope.declaresNodeId === null) continue;
      if (
        declared.has(envelope.declaresNodeId) ||
        graph.getNode(envelope.declaresNodeId)
      ) {
        throw new CandidateSemanticError(
          "duplicate-id",
          index,
          `Duplicate node id "${envelope.declaresNodeId}"`,
        );
      }
    }
    if (envelope.kind === "insertNode" && envelope.parentNodeId !== null) {
      if (!resolvable(envelope.parentNodeId)) {
        throw new CandidateSemanticError(
          "invalid-reference",
          index,
          `Node parent "${envelope.parentNodeId}" must be created earlier in the batch`,
        );
      }
    }
    if (NODE_TARGETING_CANDIDATE_KINDS.has(envelope.kind)) {
      if (envelope.targetNodeId === null) continue;
      if (!resolvable(envelope.targetNodeId)) {
        throw undeclaredTargetError(envelope.targetNodeId, index, resources);
      }
    }
    if (envelope.declaresNodeId !== null) declared.add(envelope.declaresNodeId);
  }
}

function rejectDuplicateNode(
  id: string,
  index: number,
  graph: WorkspacePage["sceneGraph"],
  created: ReadonlyMap<string, BaseNode>,
): void {
  if (created.has(id) || graph.getNode(id)) {
    throw new CandidateSemanticError(
      "duplicate-id",
      index,
      `Duplicate node id "${id}"`,
    );
  }
}

function requireParagraph(
  documents: ReadonlyMap<string, CandidateTextDocument>,
  nodeId: string,
  paragraphId: string,
  index: number,
) {
  const paragraph = documents
    .get(nodeId)
    ?.paragraphs.find(({ id }) => id === paragraphId);
  if (!paragraph)
    throw new CandidateSemanticError(
      "invalid-reference",
      index,
      `Unknown paragraph "${paragraphId}"`,
    );
  return paragraph;
}

function validateBindingTarget(
  nodeId: string,
  nodeType: BaseNode["type"],
  target: BindingTarget,
  collectionItems:
    | ReadonlyMap<string, "fills" | "strokes" | "effects">
    | undefined,
  hasLayout: boolean,
  index: number,
): void {
  const requireCollectionItem = (
    itemId: string,
    collection: "fills" | "strokes" | "effects",
  ): void => {
    if (collectionItems?.get(itemId) !== collection) {
      throw new CandidateSemanticError(
        "invalid-reference",
        index,
        `Binding target references unknown ${collection} item "${itemId}" on node "${nodeId}"`,
      );
    }
  };

  switch (target.kind) {
    case "fill":
      requireCollectionItem(target.fillKey, "fills");
      return;
    case "stroke":
      requireCollectionItem(target.strokeKey, "strokes");
      return;
    case "effect":
      requireCollectionItem(target.effectKey, "effects");
      return;
    case "text":
      if (nodeType !== "text") {
        throw new CandidateSemanticError(
          "incompatible-target",
          index,
          `Text binding target requires a text node, received "${nodeType}"`,
        );
      }
      if (target.field === "content") {
        throw new CandidateSemanticError(
          "incompatible-target",
          index,
          "Text-content variable bindings are not materialized by the current text model",
        );
      }
      return;
    case "layout":
      if (!hasLayout) {
        throw new CandidateSemanticError(
          "incompatible-target",
          index,
          `Layout binding target requires auto layout on node "${nodeId}"`,
        );
      }
      return;
    case "transform":
      if (
        target.field === "minWidth" ||
        target.field === "maxWidth" ||
        target.field === "minHeight" ||
        target.field === "maxHeight"
      ) {
        throw new CandidateSemanticError(
          "incompatible-target",
          index,
          `Transform field "${target.field}" is not materialized by the current scene model`,
        );
      }
      return;
    case "borderSide":
      throw new CandidateSemanticError(
        "incompatible-target",
        index,
        "Per-side border bindings are not materialized by the current scene model",
      );
    default:
      return;
  }
}

function validateResolvedBindingValue(
  target: BindingTarget,
  resolved: unknown,
  index: number,
): void {
  const requireBoundedNumber = (min: number, max: number): void => {
    if (
      typeof resolved !== "number" ||
      !Number.isFinite(resolved) ||
      resolved < min ||
      resolved > max
    ) {
      throw new CandidateSemanticError(
        "invalid-operation",
        index,
        `Resolved variable value for ${target.kind} target is out of range`,
      );
    }
  };

  switch (target.kind) {
    case "appearance":
      requireBoundedNumber(0, 1);
      return;
    case "fill":
      if (target.field === "opacity") requireBoundedNumber(0, 1);
      return;
    case "stroke":
      if (target.field === "opacity") requireBoundedNumber(0, 1);
      else if (target.field === "width") requireBoundedNumber(0, 10_000_000);
      return;
    case "effect":
      if (target.field === "radius") requireBoundedNumber(0, 10_000_000);
      else if (target.field !== "color") {
        requireBoundedNumber(-10_000_000, 10_000_000);
      }
      return;
    case "cornerRadius":
      requireBoundedNumber(0, 10_000_000);
      return;
    case "transform":
      if (target.field === "width" || target.field === "height") {
        requireBoundedNumber(0, 10_000_000);
      } else {
        requireBoundedNumber(-10_000_000, 10_000_000);
      }
      return;
    case "layout":
      requireBoundedNumber(0, 10_000_000);
      return;
    case "text":
      if (
        target.field === "fontSize" ||
        target.field === "lineHeight" ||
        target.field === "paragraphSpacing"
      ) {
        requireBoundedNumber(0, 1_000_000);
      } else if (target.field === "fontWeight") {
        requireBoundedNumber(1, 1_000);
      }
      return;
    default:
      return;
  }
}

function locateCollectionItem(
  graph: WorkspacePage["sceneGraph"],
  nodeId: string,
  itemId: string,
): { collection: "fills" | "strokes" | "effects"; index: number } | null {
  for (const collection of ["fills", "strokes", "effects"] as const) {
    const index = graph.findCollectionItemIndex(nodeId, collection, itemId);
    if (index >= 0) return { collection, index };
  }
  return null;
}

interface PmJsonNode {
  readonly type: string;
  readonly text?: string;
  readonly content?: readonly PmJsonNode[];
}

function paragraphPositions(
  fragment: NonNullable<BaseNode["components"]["text"]>["doc"],
): readonly { id: string; from: number; to: number; textLength: number }[] {
  const json = textFragmentToPmJson(fragment) as PmJsonNode;
  const out: { id: string; from: number; to: number; textLength: number }[] =
    [];
  let paragraphIndex = 0;
  const nodeSize = (node: PmJsonNode): number =>
    node.type === "text"
      ? (node.text?.length ?? 0)
      : 2 +
        (node.content ?? []).reduce((sum, child) => sum + nodeSize(child), 0);
  const visit = (node: PmJsonNode, position: number): void => {
    if (node.type === "paragraph") {
      const textLength = (node.content ?? []).reduce(
        (sum, child) => sum + (child.text?.length ?? 0),
        0,
      );
      out.push({
        id: `p-${paragraphIndex++}`,
        from: position + 1,
        to: position + 1 + textLength,
        textLength,
      });
    }
    let childPosition = node.type === "doc" ? position : position + 1;
    for (const child of node.content ?? []) {
      visit(child, childPosition);
      childPosition += nodeSize(child);
    }
  };
  visit(json, 0);
  return out;
}

function resolveTextRange(
  fragment: NonNullable<BaseNode["components"]["text"]>["doc"],
  range: CandidateTextRange,
): { from: number; to: number } {
  const index = paragraphOrdinal(range.paragraphId);
  const paragraph = paragraphPositions(fragment)[index];
  if (!paragraph)
    throw new Error(`Paragraph "${range.paragraphId}" disappeared`);
  return { from: paragraph.from + range.from, to: paragraph.from + range.to };
}

function resolveParagraphRange(
  fragment: NonNullable<BaseNode["components"]["text"]>["doc"],
  paragraphId: string,
): { from: number; to: number } {
  const paragraph = paragraphPositions(fragment)[paragraphOrdinal(paragraphId)];
  if (!paragraph) throw new Error(`Paragraph "${paragraphId}" disappeared`);
  return { from: paragraph.from, to: paragraph.to };
}

function paragraphOrdinal(id: string): number {
  const compact = /^p-(\d+)$/.exec(id);
  if (compact) {
    const ordinal = Number(compact[1]);
    if (ordinal >= 1) return ordinal - 1;
  }
  const scoped = /:paragraph:(\d+)$/.exec(id);
  if (scoped) return Number(scoped[1]);
  throw new Error(`Paragraph id "${id}" is not canonical`);
}

function variableKey(setId: string, path: string): string {
  return `${setId}\u0000${path}`;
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
