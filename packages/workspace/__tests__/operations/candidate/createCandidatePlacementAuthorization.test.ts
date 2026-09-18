import { createTestNode as createNode } from "@repo/engine/testing";
import { DEFAULT_FLEX_LAYOUT } from "@repo/engine/layout";
import { hashCanonicalJsonValue } from "@repo/shared";
import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import type { WorkspacePage } from "../../../src/doc/WorkspacePage";
import {
  createCandidatePlacementAuthorization,
  hashCandidatePlacementAuthorizationPayload,
  hashPlacementPageRoots,
  hashPlacementParentRecord,
  hashPlacementSiblingOrder,
  parseCandidatePlacementAuthorization,
  type CandidatePlacementTargetRequestV1,
} from "../../../src/operations/candidate";

const SOURCE_SNAPSHOT_HASH = hashCanonicalJsonValue({ source: "placement-test" });
let currentPage: WorkspacePage | null = null;

function request(target: CandidatePlacementTargetRequestV1, scope = "extend-screen") {
  return {
    authorizationId: "authorization-1",
    sourceSnapshotHash: SOURCE_SNAPSHOT_HASH,
    scope: scope as "extend-section" | "extend-screen",
    maxCreatedRoots: 2,
    page: currentPage!,
    target,
  };
}

async function withPage(
  workspaceId: string,
  run: (page: WorkspacePage) => void | Promise<void>,
) {
  const workspace = await WorkspaceTesting.open({ workspaceId });
  try {
    currentPage = workspace.getPages()[0]!;
    await run(currentPage);
  } finally {
    currentPage = null;
    await workspace.destroy();
  }
}

describe("createCandidatePlacementAuthorization", () => {
  it("authors right-of, below, and host-origin top-level targets from the supplied page", async () => {
    await withPage("placement-authorizer-top-level", (page) => {
      const anchor = createNode("frame");
      anchor.id = "anchor";
      anchor.components.transform = { x: 30, y: 40, width: 120, height: 90, rotation: 0 };
      const other = createNode("rect");
      other.id = "other";
      page.sceneGraph.addNode(anchor);
      page.sceneGraph.addNode(other);

      const rightOf = createCandidatePlacementAuthorization(
        request({
          kind: "top-level-canvas",
          anchorRootId: "anchor",
          relation: "right-of",
          hostOrigin: { x: 0, y: 0 },
          gap: 24,
        }),
      );
      const below = createCandidatePlacementAuthorization(
        request({
          kind: "top-level-canvas",
          anchorRootId: "anchor",
          relation: "below",
          hostOrigin: { x: 0, y: 0 },
          gap: 8,
        }),
      );
      const hostOrigin = createCandidatePlacementAuthorization(
        request({
          kind: "top-level-canvas",
          anchorRootId: null,
          relation: "at-host-origin",
          hostOrigin: { x: -10, y: 25 },
          gap: 0,
        }, "greenfield-screen"),
      );

      for (const authorization of [rightOf, below, hostOrigin]) {
        expect(authorization.target.kind).toBe("top-level-canvas");
        if (authorization.target.kind === "top-level-canvas") {
          expect(authorization.target.pageId).toBe(page.id);
          expect(authorization.target.expectedPageRootsHash).toBe(
            hashPlacementPageRoots(page.id, ["anchor", "other"]),
          );
        }
        expect(parseCandidatePlacementAuthorization(authorization)).toEqual(authorization);
        const { authorizationHash, ...payload } = authorization;
        expect(authorizationHash).toBe(hashCandidatePlacementAuthorizationPayload(payload));
      }
      expect(rightOf.target).toMatchObject({ relation: "right-of", anchorRootId: "anchor", gap: 24 });
      expect(below.target).toMatchObject({ relation: "below", anchorRootId: "anchor", gap: 8 });
      expect(hostOrigin.target).toMatchObject({
        relation: "at-host-origin",
        anchorRootId: null,
        hostOrigin: { x: -10, y: 25 },
      });
    });
  });

  it("authors direct child before, after, and append slots with the parent's layout kind", async () => {
    await withPage("placement-authorizer-child-slots", (page) => {
      const horizontal = createNode("frame", {
        children: { flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: "horizontal" } },
      });
      horizontal.id = "horizontal";
      const vertical = createNode("frame", {
        children: { flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: "vertical" } },
      });
      vertical.id = "vertical";
      const overlay = createNode("frame");
      overlay.id = "overlay";
      const first = createNode("rect");
      first.id = "first";
      const second = createNode("rect");
      second.id = "second";
      page.sceneGraph.addNode(horizontal);
      page.sceneGraph.addNode(vertical);
      page.sceneGraph.addNode(overlay);
      page.sceneGraph.addNode(first, horizontal.id);
      page.sceneGraph.addNode(second, horizontal.id);

      const before = createCandidatePlacementAuthorization(
        request({ kind: "child-slot", parentId: "horizontal", anchorChildId: "first", relation: "before" }, "extend-section"),
      );
      const after = createCandidatePlacementAuthorization(
        request({ kind: "child-slot", parentId: "horizontal", anchorChildId: "second", relation: "after" }, "extend-section"),
      );
      const appendVertical = createCandidatePlacementAuthorization(
        request({ kind: "child-slot", parentId: "vertical", anchorChildId: null, relation: "append" }, "extend-section"),
      );
      const appendOverlay = createCandidatePlacementAuthorization(
        request({ kind: "child-slot", parentId: "overlay", anchorChildId: null, relation: "append" }, "extend-section"),
      );

      expect(before.target).toMatchObject({
        kind: "child-slot",
        relation: "before",
        anchorChildId: "first",
        expectedLayoutKind: "horizontal-auto",
        expectedParentHash: hashPlacementParentRecord(page.sceneGraph, "horizontal"),
        expectedSiblingOrderHash: hashPlacementSiblingOrder("horizontal", ["first", "second"]),
      });
      expect(after.target).toMatchObject({
        kind: "child-slot",
        relation: "after",
        anchorChildId: "second",
        expectedLayoutKind: "horizontal-auto",
      });
      expect(appendVertical.target).toMatchObject({
        kind: "child-slot",
        relation: "append",
        anchorChildId: null,
        expectedLayoutKind: "vertical-auto",
      });
      expect(appendOverlay.target).toMatchObject({
        kind: "child-slot",
        relation: "append",
        anchorChildId: null,
        expectedLayoutKind: "overlay",
      });
    });
  });

  it("fails closed for scope, anchor, and relation contradictions", async () => {
    await withPage("placement-authorizer-invalid-targets", (page) => {
      const parent = createNode("frame");
      parent.id = "parent";
      const direct = createNode("rect");
      direct.id = "direct";
      const nested = createNode("rect");
      nested.id = "nested";
      const root = createNode("rect");
      root.id = "root";
      page.sceneGraph.addNode(parent);
      page.sceneGraph.addNode(root);
      page.sceneGraph.addNode(direct, parent.id);
      page.sceneGraph.addNode(nested, direct.id);

      expect(() => createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: "direct", relation: "before",
      }))).toThrow(/scope/i);
      expect(() => createCandidatePlacementAuthorization(request({
        kind: "top-level-canvas", anchorRootId: "direct", relation: "right-of", hostOrigin: { x: 0, y: 0 }, gap: 0,
      }, "greenfield-flow"))).toThrow(/root/i);
      expect(() => createCandidatePlacementAuthorization(request({
        kind: "top-level-canvas", anchorRootId: null, relation: "below", hostOrigin: { x: 0, y: 0 }, gap: 0,
      }, "greenfield-flow"))).toThrow(/anchor/i);
      expect(() => createCandidatePlacementAuthorization(request({
        kind: "top-level-canvas", anchorRootId: "root", relation: "at-host-origin", hostOrigin: { x: 0, y: 0 }, gap: 0,
      }, "greenfield-flow"))).toThrow(/anchor/i);
      expect(() => createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: "nested", relation: "after",
      }, "extend-section"))).toThrow(/direct child/i);
      expect(() => createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: "missing", relation: "after",
      }, "extend-section"))).toThrow(/direct child/i);
      expect(() => createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: null, relation: "before",
      }, "extend-section"))).toThrow(/anchor/i);
      expect(() => createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: "direct", relation: "append",
      }, "extend-section"))).toThrow(/anchor/i);
    });
  });

  it("rejects leaf and non-container child-slot parents", async () => {
    await withPage("placement-authorizer-parent-gate", (page) => {
      const leaf = createNode("rect");
      leaf.id = "leaf";
      const readOnly = createNode("slice");
      readOnly.id = "read-only";
      page.sceneGraph.addNode(leaf);
      page.sceneGraph.addNode(readOnly);

      for (const parentId of ["leaf", "read-only"]) {
        expect(() => createCandidatePlacementAuthorization(request({
          kind: "child-slot", parentId, anchorChildId: null, relation: "append",
        }, "extend-section"))).toThrow(/accept children/i);
      }
    });
  });

  it("rejects a real component instance as a read-only child-slot parent", async () => {
    await withPage("placement-authorizer-instance-parent", (page) => {
      const componentSet = createNode("frame");
      componentSet.id = "component-set";
      componentSet.components.componentSet = {
        defaultVariantId: "variant",
        variantAxes: [],
      };
      const variant = createNode("frame");
      variant.id = "variant";
      variant.components.componentVariant = { coordinates: {} };
      const instance = createNode("frame");
      instance.id = "instance";
      instance.components.instance = {
        componentSetId: componentSet.id,
        variantId: variant.id,
      };
      page.sceneGraph.addNode(componentSet);
      page.sceneGraph.addNode(variant, componentSet.id);
      page.sceneGraph.addNode(instance);

      expect(() => createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: instance.id, anchorChildId: null, relation: "append",
      }, "extend-section"))).toThrow(/accept children/i);
    });
  });

  it("captures parent and sibling fingerprints from the supplied page state", async () => {
    await withPage("placement-authorizer-fingerprints", (page) => {
      const parent = createNode("frame");
      parent.id = "parent";
      const first = createNode("rect");
      first.id = "first";
      const second = createNode("rect");
      second.id = "second";
      page.sceneGraph.addNode(parent);
      page.sceneGraph.addNode(first, parent.id);
      page.sceneGraph.addNode(second, parent.id);

      const beforeMutation = createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: null, relation: "append",
      }, "extend-section"));
      page.sceneGraph.updateNode(parent.id, { name: "renamed" });
      const afterParentMutation = createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: null, relation: "append",
      }, "extend-section"));
      page.sceneGraph.reorderChildren(parent.id, [second.id, first.id]);
      const afterSiblingOrderMutation = createCandidatePlacementAuthorization(request({
        kind: "child-slot", parentId: "parent", anchorChildId: null, relation: "append",
      }, "extend-section"));

      expect(beforeMutation.target).toMatchObject({ kind: "child-slot" });
      expect(afterParentMutation.target).toMatchObject({ kind: "child-slot" });
      expect(afterSiblingOrderMutation.target).toMatchObject({ kind: "child-slot" });
      if (
        beforeMutation.target.kind !== "child-slot" ||
        afterParentMutation.target.kind !== "child-slot" ||
        afterSiblingOrderMutation.target.kind !== "child-slot"
      ) {
        expect.unreachable("expected child slot targets");
      }
      expect(afterParentMutation.target.expectedParentHash).not.toBe(beforeMutation.target.expectedParentHash);
      expect(afterParentMutation.target.expectedSiblingOrderHash).toBe(beforeMutation.target.expectedSiblingOrderHash);
      expect(afterSiblingOrderMutation.target.expectedParentHash).toBe(afterParentMutation.target.expectedParentHash);
      expect(afterSiblingOrderMutation.target.expectedSiblingOrderHash).not.toBe(
        afterParentMutation.target.expectedSiblingOrderHash,
      );
    });
  });
});
