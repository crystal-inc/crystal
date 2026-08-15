import {
  canNodeTypeCarryComponent,
  textFragmentToPmJson,
  type BaseNode,
  type NodeComponents,
} from "@repo/engine/nodes";
import { COLLECTION_KEYS, type CollectionKey } from "@repo/engine/scene";
import type { PropertySourceTarget } from "@repo/engine/tokens";
import type { WorkspacePage } from "../../doc/WorkspacePage";
import { CandidateSemanticError } from "./candidateApplyTypes";
import {
  isTouchableNodeId,
  mutableRegionOfAuthority,
  type CandidateAuthorityV1,
} from "./candidateAuthority";
import type {
  CandidateOperation,
  CandidateOperationEnvelope,
  CandidateTextDocument,
  CandidateTextRange,
} from "./candidateOperation";
import type { ValidatedImmutableContext } from "./candidateImmutableResources";

export function requireComponentSupport(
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

export function undeclaredTargetError(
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
 * skipped so later entries are still checked; body parsing retains ownership
 * of the canonical malformed-field diagnostic.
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

export function assertCandidateReferenceOrder(
  envelopes: readonly CandidateOperationEnvelope[],
  graph: WorkspacePage["sceneGraph"],
  resources: Pick<ValidatedImmutableContext, "nodeIds">,
  authority: CandidateAuthorityV1,
): void {
  const declared = new Set<string>();
  const mutable = mutableRegionOfAuthority(authority);
  const resolvable = (id: string): boolean =>
    isTouchableNodeId(id, declared, mutable);
  for (const envelope of envelopes) {
    const { index } = envelope;
    if (envelope.kind === "insertNode" || envelope.kind === "createInstance") {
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

export function rejectDuplicateNode(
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

export function requireTextNode(
  nodeId: string,
  index: number,
  created: ReadonlyMap<string, BaseNode>,
): void {
  if (created.get(nodeId)?.type !== "text") {
    throw new CandidateSemanticError(
      "incompatible-target",
      index,
      `Text operation target "${nodeId}" must be a text node created earlier`,
    );
  }
}

export function requireParagraph(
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

export function validateBindingTarget(
  nodeId: string,
  nodeType: BaseNode["type"],
  target: PropertySourceTarget,
  collectionItems: ReadonlyMap<string, CollectionKey> | undefined,
  hasLayout: boolean,
  index: number,
): void {
  const requireCollectionItem = (
    itemId: string,
    collection: CollectionKey,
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
    case "composite":
      if (
        target.property === "text.typography" &&
        !canNodeTypeCarryComponent(nodeType, "text")
      ) {
        throw new CandidateSemanticError(
          "incompatible-target",
          index,
          `Typography binding target requires a text node, received "${nodeType}"`,
        );
      }
      return;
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

export function validateResolvedBindingValue(
  target: PropertySourceTarget,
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
    case "composite":
      return;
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

export function locateCollectionItem(
  graph: WorkspacePage["sceneGraph"],
  nodeId: string,
  itemId: string,
): { collection: CollectionKey; index: number } | null {
  for (const collection of COLLECTION_KEYS) {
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

export function resolveTextRange(
  fragment: NonNullable<BaseNode["components"]["text"]>["doc"],
  range: CandidateTextRange,
): { from: number; to: number } {
  const index = paragraphOrdinal(range.paragraphId);
  const paragraph = paragraphPositions(fragment)[index];
  if (!paragraph)
    throw new Error(`Paragraph "${range.paragraphId}" disappeared`);
  return { from: paragraph.from + range.from, to: paragraph.from + range.to };
}

export function resolveParagraphRange(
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

export function variableKey(setId: string, path: string): string {
  return `${setId}\u0000${path}`;
}
