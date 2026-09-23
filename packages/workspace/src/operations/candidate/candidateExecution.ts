import {
  applyListKindToYFragment,
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  buildTextDocFragment,
} from "@repo/engine/nodes";
import {
  canBindToken,
  writeResolvedValue,
  writeValueSourceEntry,
} from "@repo/engine/tokens";
import { WorkspaceDoc } from "../../doc/WorkspaceDoc";
import type { WorkspacePage } from "../../doc/WorkspacePage";
import { applyEditIntentsToGraph } from "../applyEditIntents";
import { buildCandidateNode } from "./buildCandidateNode";
import { createCandidateInstance } from "./createCandidateInstance";
import {
  assertAndApplyCandidateRootPlacement,
  assertCandidatePlacementPlan,
  CandidatePlacementError,
} from "./candidatePlacementExecution";
import {
  locateCollectionItem,
  resolveParagraphRange,
  resolveTextRange,
} from "./candidateValidationHelpers";
import type {
  ApplyCandidateOperationsInput,
  CandidateExecutionTestSeam,
  ValidationPlan,
} from "./candidateApplyTypes";

export function executePlan(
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
        graph.updateComponent(
          operation.nodeId,
          component,
          value as never,
          component === "transform" &&
            operation.patch.preserveFractionalTransform
            ? { preserveFractionalTransform: true }
            : undefined,
        );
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
            tokenRef: operation.mark.tokenRef,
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
      case "applyToken": {
        const prepared = plan.preparedBindings.get(operationIndex)!;
        if (prepared.kind === "property-source") {
          const applied = applyEditIntentsToGraph(workspace, graph, {
            pageId: page.id,
            intents: prepared.source.intents,
          });
          if (applied.length === 0) {
            throw new Error(
              `Token "${operation.binding.path}" produced no Property edit`,
            );
          }
          break;
        }
        const token = prepared.token;
        if (operation.binding.target.kind === "composite") {
          throw new Error("Composite Property source was not prepared");
        }
        if (!canBindToken(token, operation.binding.target)) {
          throw new Error(
            `Token "${operation.binding.path}" is incompatible with target`,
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
          workspace.tokenStore.getBaseFontSize(),
          operation.binding.path,
        );
        break;
      }
      case "createTokenSet":
        workspace.tokenStore.addSet({ ...operation.set, tokens: {} });
        break;
      case "setToken": {
        // A candidate names tokens by path; the store is identity-keyed, so
        // every candidate-authored token gets a fresh allocated id. The
        // validation pass already proved the path is free, so a write failure
        // here is a store-level invariant breach, not a candidate error.
        const [tokenId] =
          workspace.tokenStore.allocateTokenIdentities(1);
        const result = workspace.tokenStore.setToken(
          operation.token.setId,
          tokenId!,
          {
            ...structuredClone(operation.token.definition),
            path: operation.token.path,
          },
        );
        if (!result.ok) {
          throw new Error(
            `Candidate token "${operation.token.path}" was rejected by the store: ${result.reason}`,
          );
        }
        break;
      }
      case "createThemeGroup":
        workspace.tokenStore.addTokenThemeGroup({
          ...operation.themeGroup,
          themeIds: [
            ...(plan.finalCollectionModeIds.get(operation.themeGroup.id) ?? []),
          ],
        });
        break;
      case "addTheme":
        workspace.tokenStore.addTokenTheme(
          structuredClone(operation.theme),
        );
        break;
      case "setActiveTheme":
        workspace.tokenStore.setActiveTokenTheme(
          operation.themeGroupId,
          operation.themeId,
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
    }
    afterOperationApplied?.(operationIndex);
  }
}

export async function verifyPlanOnIsolatedClone(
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
  for (const setId of targetWorkspace.tokenStore.getSets().keys()) {
    targetWorkspace.tokenStore.removeSet(setId);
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

  for (const set of sourceWorkspace.tokenStore.getSets().values()) {
    // A materialized set holds its tokens in an id-keyed Map; `addSet`
    // takes the same id-keyed shape as a plain record, so the clone preserves
    // every token identity rather than reallocating one per dry run.
    const result = targetWorkspace.tokenStore.addSet({
      id: set.id,
      name: set.name,
      tokens: Object.fromEntries(
        [...set.tokens].map(([tokenId, token]) => [
          tokenId,
          structuredClone(token),
        ]),
      ),
    });
    if (!result.ok) {
      throw new Error(
        `Dry-run clone rejected token set "${set.id}": ${result.reason}`,
      );
    }
  }
  for (const mode of sourceWorkspace.tokenStore
    .getTokenThemes()
    .values()) {
    targetWorkspace.tokenStore.addTokenTheme(structuredClone(mode));
  }
  for (const collection of sourceWorkspace.tokenStore
    .getTokenThemeGroups()
    .values()) {
    targetWorkspace.tokenStore.addTokenThemeGroup(
      structuredClone(collection),
    );
  }
  for (const [
    themeGroupId,
    themeId,
  ] of sourceWorkspace.tokenStore.getActiveTokenThemes()) {
    targetWorkspace.tokenStore.setActiveTokenTheme(themeGroupId, themeId);
  }
  targetWorkspace.tokenStore.setBaseFontSize(
    sourceWorkspace.tokenStore.getBaseFontSize(),
  );
}
