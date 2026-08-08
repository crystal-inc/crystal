import {
  canAcceptChild,
  type BaseNode,
  type NodeComponents,
} from "@repo/engine/nodes";
import { COLLECTION_KEYS, type CollectionKey } from "@repo/engine/scene";
import {
  canBindVariable,
  findReferences,
  forEachSource,
  isResolved,
  resolveVariableValue,
  resolvedValueToParsedLiteral,
  type Variable,
} from "@repo/engine/variables";
import { AtomicError } from "../../atomic";
import { WorkspaceActionRunner } from "../../mutations";
import {
  parseCandidateOperationBodies,
  readCandidateOperationEntries,
  readCandidateOperationEnvelopes,
  type CandidateTextDocument,
} from "./candidateOperation";
import {
  buildCandidateInstanceNode,
  type PreparedCandidateInstance,
} from "./createCandidateInstance";
import { buildCandidateNode } from "./buildCandidateNode";

import {
  CandidateSemanticError,
  type ApplyCandidateOperationsInput,
  type CandidateApplyFailure,
  type CandidateApplyResult,
  type CandidateDiagnostic,
  type CandidateExecutionTestSeam,
  type PreparedCandidateBinding,
  type ValidationPlan,
} from "./candidateApplyTypes";
import {
  canBindVariableToTextMark,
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
  requireTextNode,
  undeclaredTargetError,
  validateBindingTarget,
  validateResolvedBindingValue,
  variableKey,
} from "./candidateValidationHelpers";

export { createCandidateImmutableResourceContext } from "./candidateImmutableResources";
export type {
  ApplyCandidateOperationsInput,
  CandidateApplyFailure,
  CandidateApplyResult,
  CandidateApplySuccess,
  CandidateDiagnostic,
  CandidateImmutableResourceContext,
  CreateCandidateImmutableResourceContextInput,
} from "./candidateApplyTypes";

export async function applyCandidateOperations(
  input: ApplyCandidateOperationsInput,
  testSeam?: CandidateExecutionTestSeam,
): Promise<CandidateApplyResult> {
  let plan: ValidationPlan;
  try {
    plan = validateBatch(input);
  } catch (cause) {
    return failureFrom(cause);
  }

  try {
    await verifyPlanOnIsolatedClone(input, plan, testSeam);
    await testSeam?.beforeTargetCommit?.();
  } catch (cause) {
    return failureFrom(
      new CandidateSemanticError(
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
  const runner =
    input.runner ??
    new WorkspaceActionRunner(input.workspace, {
      ownerId: "candidate-executor",
    });
  const commit = await runner.run("Apply candidate", () => {
    const currentPlan = validateBatch(input);
    executePlan(
      input.workspace,
      input.page,
      currentPlan,
      testSeam?.afterTargetOperationApplied,
    );
    plan = currentPlan;
  });
  if (!commit.ok) {
    const cause = commit.error.cause ?? commit.error;
    const semanticCause =
      cause instanceof AtomicError && cause.cause instanceof CandidateSemanticError
        ? cause.cause
        : cause instanceof CandidateSemanticError
          ? cause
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

  return Object.freeze({
    ok: true,
    rootIds: Object.freeze([...plan.rootIds]),
    operationNativeIds: Object.freeze(
      plan.operationNativeIds.map((ids) => Object.freeze([...ids])),
    ),
    candidateToNativeId: Object.freeze(
      Object.assign(Object.create(null) as Record<string, string>, plan.candidateToNativeId),
    ),
    diagnostics: Object.freeze([]),
  });
}

function validateBatch(input: ApplyCandidateOperationsInput): ValidationPlan {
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
  const resources = validateImmutableContext(input);
  const graph = input.page.sceneGraph;
  const store = input.workspace.variableStore;

  assertCandidateReferenceOrder(
    readCandidateOperationEnvelopes(entries),
    graph,
    resources,
  );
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

  const requireCreatedNode = (nodeId: string, index: number): void => {
    if (!createdNodes.has(nodeId)) {
      throw undeclaredTargetError(nodeId, index, resources);
    }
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
      if (!parent) break;
      chain.push(parent);
      parentId = parent.parentId;
    }
    return chain;
  };
  const batchDescendants = (nodeId: string): BaseNode[] => {
    const out: BaseNode[] = [];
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
   * Every placement in the batch goes through the engine's single source of
   * truth for where a node may live. `SceneGraph.addNode` does NOT enforce it
   * (contrary to the engine README), so without this the candidate path would
   * commit structurally illegal documents — a child under a read-only
   * `instance`, a `section` under a `frame`, a root-only `slice` under a
   * container, a child under any leaf type.
   */
  const requireLegalPlacement = (
    parent: BaseNode,
    child: BaseNode,
    index: number,
  ): void => {
    if (
      !canAcceptChild(
        parent,
        child,
        () => batchAncestors(parent.id),
        batchDescendants,
      )
    ) {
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
        if (parentId !== null && !createdNodes.has(parentId)) {
          throw new CandidateSemanticError(
            "invalid-reference",
            index,
            `Node parent "${parentId}" must be created earlier in the batch`,
          );
        }
        const node = buildCandidateNode(operation.node);
        for (const key of Object.keys(node.components)) {
          requireComponentSupport(type, key as keyof NodeComponents, index);
        }
        if (parentId !== null) {
          requireLegalPlacement(createdNodes.get(parentId)!, node, index);
          getOrCreate(childIdsByParent, parentId, () => []).push(id);
        }
        createdNodes.set(id, node);
        validateNodeResourceReferences(operation.node, resources, index);
        createdNodeHasLayout.set(
          id,
          operation.node.components.children?.layout != null,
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
          const byId = getOrCreate(collectionItems, id, () => new Map());
          for (const entry of entries) {
            if (!entry.referenceId) continue;
            if (byId.has(entry.referenceId)) {
              throw new CandidateSemanticError(
                "duplicate-id",
                index,
                `Duplicate collection item id "${entry.referenceId}" on node "${id}"`,
              );
            }
            byId.set(entry.referenceId, collection);
          }
        }
        operationNativeIds.push([id]);
        break;
      }
      case "updateComponent":
        requireCreatedNode(operation.nodeId, index);
        requireComponentSupport(
          createdNodes.get(operation.nodeId)!.type,
          operation.patch.component,
          index,
        );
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
      case "insertCollectionItem": {
        requireCreatedNode(operation.nodeId, index);
        // Inserting the first item MATERIALIZES the component, so this is a
        // component write and takes the same type gate as `updateComponent`.
        requireComponentSupport(
          createdNodes.get(operation.nodeId)!.type,
          operation.item.collection,
          index,
        );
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
        requireCreatedNode(operation.nodeId, index);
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
        requireCreatedNode(operation.nodeId, index);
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
        requireTextNode(operation.nodeId, index, createdNodes);
        textDocuments.set(operation.nodeId, operation.document);
        operationNativeIds.push([operation.nodeId]);
        break;
      case "applyTextMark": {
        requireTextNode(operation.nodeId, index, createdNodes);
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
        requireTextNode(operation.nodeId, index, createdNodes);
        requireParagraph(
          textDocuments,
          operation.nodeId,
          operation.paragraphId,
          index,
        );
        operationNativeIds.push([operation.nodeId]);
        break;
      case "applyListKind":
        requireTextNode(operation.nodeId, index, createdNodes);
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
        createdNodes.set(operation.nodeId, buildCandidateInstanceNode(prepared));
        createdNodeHasLayout.set(operation.nodeId, false);
        candidateToNativeId[operation.nodeId] = operation.nodeId;
        preparedInstances.set(index, prepared);
        rootIds.push(operation.nodeId);
        operationNativeIds.push([operation.nodeId]);
        break;
      }
      case "applyVariable": {
        requireCreatedNode(operation.nodeId, index);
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
          createdNodes.get(operation.nodeId)!.type,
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
    }
  }

  return {
    operations,
    rootIds,
    operationNativeIds,
    candidateToNativeId,
    finalCollectionModeIds,
    preparedInstances,
    preparedBindings,
  };
}


function failureFrom(cause: unknown): CandidateApplyFailure {
  const diagnostic: CandidateDiagnostic =
    cause instanceof CandidateSemanticError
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

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const current = map.get(key);
  if (current !== undefined) return current;
  const next = create();
  map.set(key, next);
  return next;
}
