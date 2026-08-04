import { getParentingConfig, hasComponent, type BaseNode } from "@repo/engine/nodes";
import type { WorkspacePage } from "../../doc/WorkspacePage";
import {
  hashCandidatePlacementAuthorizationPayload,
  parseCandidatePlacementAuthorization,
  type CandidatePlacementAuthorizationV1,
  type GenerationScope,
} from "./candidatePlacementContracts";
import {
  hashPlacementPageRoots,
  hashPlacementParentRecord,
  hashPlacementSiblingOrder,
} from "./candidatePlacementFingerprints";

export type CandidatePlacementTargetRequestV1 =
  | {
      readonly kind: "top-level-canvas";
      readonly anchorRootId: string | null;
      readonly relation: "right-of" | "below" | "at-host-origin";
      readonly hostOrigin: { readonly x: number; readonly y: number };
      readonly gap: number;
    }
  | {
      readonly kind: "child-slot";
      readonly parentId: string;
      readonly anchorChildId: string | null;
      readonly relation: "before" | "after" | "append";
    };

export interface CreateCandidatePlacementAuthorizationInput {
  readonly authorizationId: string;
  readonly sourceSnapshotHash: string;
  readonly scope: GenerationScope;
  readonly maxCreatedRoots: number;
  readonly page: WorkspacePage;
  readonly target: CandidatePlacementTargetRequestV1;
}

function assertTopLevelScope(scope: GenerationScope): void {
  if (
    scope !== "greenfield-screen" &&
    scope !== "greenfield-flow" &&
    scope !== "extend-screen"
  ) {
    throw new Error(`Generation scope "${scope}" requires a child-slot target`);
  }
}

function assertChildSlotScope(scope: GenerationScope): void {
  if (scope !== "extend-section") {
    throw new Error(`Generation scope "${scope}" requires a top-level-canvas target`);
  }
}

function expectedLayoutKind(parent: ReturnType<WorkspacePage["sceneGraph"]["getNode"]>) {
  const mode = parent?.components.children?.layout?.mode;
  if (mode === "horizontal") return "horizontal-auto" as const;
  if (mode === "vertical") return "vertical-auto" as const;
  return "overlay" as const;
}

/**
 * Authorization happens before candidate roots exist, so this deliberately
 * checks only whether the parent is capable of hosting any child. The binder
 * later applies the child-kind and graph-relational checks to each realized
 * root through `canAcceptChildInGraph`.
 */
function acceptsAnyCandidateChild(parent: BaseNode): boolean {
  return getParentingConfig(parent).acceptsChildren && !hasComponent(parent, "instance");
}

export function createCandidatePlacementAuthorization(
  input: CreateCandidatePlacementAuthorizationInput,
): CandidatePlacementAuthorizationV1 {
  const { page, target } = input;
  const graph = page.sceneGraph;

  if (target.kind === "top-level-canvas") {
    assertTopLevelScope(input.scope);
    const rootIds = [...graph.getRootIds()];
    const anchorIsRequired = target.relation === "right-of" || target.relation === "below";
    if (anchorIsRequired !== (target.anchorRootId !== null)) {
      throw new Error(`${target.relation} has a contradictory top-level anchor`);
    }
    if (target.anchorRootId !== null) {
      if (!rootIds.includes(target.anchorRootId) || !graph.getNode(target.anchorRootId)) {
        throw new Error(`Top-level anchor "${target.anchorRootId}" must be an existing page root`);
      }
    }

    const payload = {
      schemaVersion: 1 as const,
      authorizationId: input.authorizationId,
      sourceSnapshotHash: input.sourceSnapshotHash,
      scope: input.scope,
      maxCreatedRoots: input.maxCreatedRoots,
      target: {
        kind: "top-level-canvas" as const,
        pageId: page.id,
        anchorRootId: target.anchorRootId,
        relation: target.relation,
        hostOrigin: { x: target.hostOrigin.x, y: target.hostOrigin.y },
        gap: target.gap,
        expectedPageRootsHash: hashPlacementPageRoots(page.id, rootIds),
      },
    };
    return parseCandidatePlacementAuthorization({
      ...payload,
      authorizationHash: hashCandidatePlacementAuthorizationPayload(payload),
    });
  }

  assertChildSlotScope(input.scope);
  const parent = graph.getNode(target.parentId);
  if (!parent) throw new Error(`Child-slot parent "${target.parentId}" is missing`);
  if (!acceptsAnyCandidateChild(parent)) {
    throw new Error(`Child-slot parent "${target.parentId}" does not accept children`);
  }
  const childIds = [...graph.getChildIds(parent.id)];
  const anchorIsRequired = target.relation === "before" || target.relation === "after";
  if (anchorIsRequired !== (target.anchorChildId !== null)) {
    throw new Error(`${target.relation} has a contradictory child-slot anchor`);
  }
  if (target.anchorChildId !== null && !childIds.includes(target.anchorChildId)) {
    throw new Error(`Child-slot anchor "${target.anchorChildId}" must be an existing direct child`);
  }

  const payload = {
    schemaVersion: 1 as const,
    authorizationId: input.authorizationId,
    sourceSnapshotHash: input.sourceSnapshotHash,
    scope: input.scope,
    maxCreatedRoots: input.maxCreatedRoots,
    target: {
      kind: "child-slot" as const,
      parentId: parent.id,
      anchorChildId: target.anchorChildId,
      relation: target.relation,
      expectedParentHash: hashPlacementParentRecord(graph, parent.id),
      expectedSiblingOrderHash: hashPlacementSiblingOrder(parent.id, childIds),
      expectedLayoutKind: expectedLayoutKind(parent),
    },
  };
  return parseCandidatePlacementAuthorization({
    ...payload,
    authorizationHash: hashCandidatePlacementAuthorizationPayload(payload),
  });
}
