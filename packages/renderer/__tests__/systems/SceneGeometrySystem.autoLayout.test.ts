import { describe, it, expect, afterEach } from "vitest";
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { type NodeComponents } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import { DEFAULT_LAYOUT_CONFIG, type LayoutConfig } from "@repo/engine/layout";
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from "../../src/systems/SceneGeometryProjection";
import {
  graphGeometryRead,
  writeGeometryPlan,
} from "../../src/systems/sceneGeometry/readPlan";
import type { DirtyFlags } from "../../src/types";
import { setActiveTextLayoutSource } from "../../src/render-core/readback/activeTextLayoutSource";
import { setActiveTextLayoutMetricsProvider } from "../../src/text-metrics";
import type { TextLayoutMetricsProvider } from "../../src/text-metrics/types";
import { clearTextIntrinsicMetricsCache } from "../../src/systems/sceneGeometry/textIntrinsicSize";
import type { LayoutResult } from "../../src/shapes/text/types";

function makeContext(g: ReturnType<typeof createStandaloneSceneGraph>) {
  // Minimal SharedEngineContext stub — only what SceneGeometrySystem touches.
  // Use the graph itself as the source of truth, and route updates back through it.
  return {
    state: {
      getGraph: () => g,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => write(),
      updateComponent: (id: string, key: never, partial: never) =>
        g.updateComponent(id, key, partial),
    },
  } as never;
}

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map<string, Set<keyof NodeComponents>>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

describe("SceneGeometrySystem — slice children", () => {
  it("does not relocate slice nodes inside an auto-layout frame", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: DEFAULT_LAYOUT_CONFIG });

    const rect = createNode("rect", {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);
    const slice = createNode("slice", {
      transform: { x: 123, y: 456, width: 30, height: 30, rotation: 0 },
    });
    g.addNode(slice, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    const sliceAfter = g.getNode(slice.id);
    expect(sliceAfter?.components.transform.x).toBe(123);
    expect(sliceAfter?.components.transform.y).toBe(456);
  });
});

describe("SceneGeometrySystem — same-frame convergence (§14.9)", () => {
  it("re-feeds reflowed child ids into THIS frame dirty set + nodeTouches", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: DEFAULT_LAYOUT_CONFIG });

    // Two children placed at the wrong positions — auto-layout will move them.
    const a = createNode("rect", {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(a, frame.id);
    const b = createNode("rect", {
      transform: { x: 888, y: 888, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(b, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    system.update(dirty);

    // Each reflowed child must be re-fed into THIS frame's dirty set so
    // rendering.render(dirty) repaints it without a one-frame lag.
    expect(dirty.nodes.has(a.id)).toBe(true);
    expect(dirty.nodes.has(b.id)).toBe(true);
    // Precise component touch drives the transform-vs-geometry split.
    expect(dirty.nodeTouches.get(a.id)?.has("transform")).toBe(true);
    expect(dirty.nodeTouches.get(b.id)?.has("transform")).toBe(true);
  });

  it("does not add anything to a dirty set already carrying __all__", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: DEFAULT_LAYOUT_CONFIG });
    const child = createNode("rect", {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    dirty.nodes.add("__all__");
    system.update(dirty);

    // __all__ already covers a full resync; nodeTouches must stay empty
    // (the DirtyTracker contract forbids touches alongside __all__).
    expect(dirty.nodeTouches.size).toBe(0);
    expect(dirty.nodes.has(child.id)).toBe(false);
  });

  it("merges transform into an existing nodeTouches entry for a reflowed child", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: DEFAULT_LAYOUT_CONFIG });
    const child = createNode("rect", {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    dirty.nodes.add(child.id);
    dirty.nodeTouches.set(child.id, new Set<keyof NodeComponents>(["fills"]));
    system.update(dirty);

    const touched = dirty.nodeTouches.get(child.id);
    expect(touched?.has("fills")).toBe(true);
    expect(touched?.has("transform")).toBe(true);
  });

  it("settles on the second update: no writes, no new dirty ids (idempotent)", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: DEFAULT_LAYOUT_CONFIG });
    const child = createNode("rect", {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    // First frame: reflow writes + re-feed.
    system.update(emptyDirty());

    // Second frame on the settled graph: version gate may or may not skip, but
    // either way no transform should change and nothing new should be re-fed
    // for an already-settled position.
    const settled = g.getNode(child.id)?.components.transform;
    const dirty2 = emptyDirty();
    system.update(dirty2);
    const after = g.getNode(child.id)?.components.transform;

    expect(after?.x).toBe(settled?.x);
    expect(after?.y).toBe(settled?.y);
    expect(dirty2.nodes.size).toBe(0);
  });
});

describe("SceneGeometryProjection — wrapped alignSelf integration (EXT-2)", () => {
  it("resolves wrapped lines and a per-child max alignment through the real pipeline", () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 140, height: 1 },
      children: {
        layout: {
          ...DEFAULT_LAYOUT_CONFIG,
          mode: "horizontal",
          crossAxisAlign: "min",
          paddingTop: 10,
          paddingRight: 10,
          paddingBottom: 10,
          paddingLeft: 10,
          gap: 10,
          widthSizing: "fixed",
          heightSizing: "hug",
          wrap: true,
        },
      },
    });
    graph.addNode(frame);
    const firstTall = createNode("rect", {
      transform: { x: 500, y: 500, width: 60, height: 40 },
    });
    const firstShort = createNode("rect", {
      transform: { x: 500, y: 500, width: 50, height: 20 },
    });
    const secondTall = createNode("rect", {
      transform: { x: 500, y: 500, width: 70, height: 30 },
    });
    const secondPinned = createNode("rect", {
      transform: { x: 500, y: 500, width: 40, height: 10 },
      layoutChild: {
        sizingAlongPrimary: "fixed",
        sizingAlongCross: "fixed",
        isAbsolute: false,
        alignSelf: "max",
      },
    });
    for (const child of [firstTall, firstShort, secondTall, secondPinned]) {
      graph.addNode(child, frame.id);
    }

    const projection = new SceneGeometryProjection();
    const first = projection.project(graphGeometryRead(graph));
    expect(first.diagnostics).toEqual([]);
    writeGeometryPlan(graph, first.patches);

    expect(graph.getNode(firstTall.id)?.components.transform).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(graph.getNode(firstShort.id)?.components.transform).toMatchObject({
      x: 80,
      y: 10,
    });
    expect(graph.getNode(secondTall.id)?.components.transform).toMatchObject({
      x: 10,
      y: 60,
    });
    expect(graph.getNode(secondPinned.id)?.components.transform).toMatchObject({
      x: 90,
      y: 80,
    });
    expect(graph.getNode(frame.id)?.components.transform.height).toBe(100);

    const second = projection.project(graphGeometryRead(graph));
    expect(second.diagnostics).toEqual([]);
    expect(second.patches.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// L3-baseline — cross-axis baseline alignment, text-baseline plumbing
// ---------------------------------------------------------------------------

// Both text-layout seams are module-level singletons; clear them after every
// test so a registered stub can't leak into an unrelated test.
afterEach(() => {
  setActiveTextLayoutSource(null);
  setActiveTextLayoutMetricsProvider(null);
});

/**
 * A canonical-metrics fixture reporting a fixed first-line baseline (or `null`
 * = no line to report yet). `baselineFromTop` is read live so a test can flip
 * it between passes, the way a font arriving mid-session does.
 *
 * `logicalSize` deliberately equals the authored 50 × 30 box, so the intrinsic
 * SIZING stage has nothing to change and each assertion below is about the
 * BASELINE alone.
 */
function stubMetricsProvider(
  getBaseline: (nodeId: string) => number | null,
): TextLayoutMetricsProvider {
  let lastNodeId = "";
  return {
    internFont: () => 1,
    measureText: (request) => {
      lastNodeId = request.nodeId;
      const baselineFromTop = getBaseline(lastNodeId);
      return {
        revision: request.revision,
        logicalSize: { width: 50, height: 30 },
        firstLine:
          baselineFromTop === null
            ? null
            : { blockSize: 30, baselineFromTop },
        inkBounds: null,
      };
    },
  };
}

const BASELINE_LAYOUT: LayoutConfig = {
  ...DEFAULT_LAYOUT_CONFIG,
  mode: "horizontal",
  crossAxisAlign: "baseline",
  widthSizing: "fixed",
  heightSizing: "fixed",
};

describe("SceneGeometrySystem — baseline cross-align", () => {
  it("reads a text child's baseline from the canonical metrics, not the layout-snapshot read-back", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: BASELINE_LAYOUT });

    const text = createNode("text", {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
    });
    g.addNode(text, frame.id);
    const rect = createNode("rect", {
      transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    // The canonical measurement reports the first line's baseline at 20px.
    setActiveTextLayoutMetricsProvider(
      stubMetricsProvider((id) => (id === text.id ? 20 : null)),
    );
    // A read-back snapshot claiming a DIFFERENT baseline is installed at the
    // same time and must be ignored: sizing and baseline alignment come from
    // the metrics seam, positions from this one. If geometry ever reads this
    // again, the row lands at 50 - 5 = 45 and this test says so.
    setActiveTextLayoutSource({
      getLayoutSnapshot: (id) =>
        id === text.id
          ? ({
              lines: [
                { blockStart: 0, baseline: 5 } as LayoutResult["lines"][number],
              ],
              truncated: false,
              writingMode: "horizontal-tb",
              inlineSize: 0,
              blockSize: 0,
            } satisfies LayoutResult)
          : null,
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    // maxBaseline = max(text 20, rect 50 [non-text → crossSize]) = 50.
    // text y = 50 - 20 = 30; rect y = 50 - 50 = 0.
    expect(g.getNode(text.id)?.components.transform.y).toBe(30);
    expect(g.getNode(rect.id)?.components.transform.y).toBe(0);
    // Baseline coincidence: text baseline (30 + 20) == rect bottom (0 + 50).
    expect(g.getNode(text.id)!.components.transform.y + 20).toBe(50);
  });

  it("FOUT bottom-aligns while no line is measurable, then re-aligns once the font lands and the cache is dropped", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: BASELINE_LAYOUT });

    const text = createNode("text", {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
    });
    g.addNode(text, frame.id);
    const rect = createNode("rect", {
      transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    // Pass 1: the measurement reports no first line for the text node (its
    // font has not arrived) → there is no baseline, so the row bottom-aligns.
    let baseline: number | null = null;
    const provider = stubMetricsProvider((id) =>
      id === text.id ? baseline : null,
    );
    setActiveTextLayoutMetricsProvider(provider);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    // The authored 50×30 box is unchanged (the fixture measures it at its own
    // size) and the no-baseline path bottom-aligns it: y = 50 - 30.
    expect(g.getNode(text.id)?.components.transform.y).toBe(20);

    // Pass 2: the font lands. In production `fontPushChannel.onFontPushed`
    // drops the measurement cache at render-core's single font-registration
    // choke point; without that the cached "no line" answer would survive an
    // unchanged payload forever. Model exactly that, then re-feed the frame.
    baseline = 20;
    clearTextIntrinsicMetricsCache(provider);
    system.update({
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([frame.id]),
    });

    // Now text y = 50 - 20 = 30 (baseline-aligned).
    expect(g.getNode(text.id)?.components.transform.y).toBe(30);
  });

  it("has no baseline at all when no canonical metrics authority is installed", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, "children", { layout: BASELINE_LAYOUT });

    const text = createNode("text", {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
    });
    g.addNode(text, frame.id);
    const rect = createNode("rect", {
      transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    // A read-back snapshot IS available. Before CRY-165 the baseline oracle
    // would have taken it (and, failing that, measured with Canvas 2D or an
    // estimate). Now there is no authority, so there is no baseline — the row
    // bottom-aligns visibly rather than aligning to a number no font produced.
    setActiveTextLayoutSource({
      getLayoutSnapshot: (id) =>
        id === text.id
          ? ({
              lines: [
                { blockStart: 0, baseline: 20 } as LayoutResult["lines"][number],
              ],
              truncated: false,
              writingMode: "horizontal-tb",
              inlineSize: 0,
              blockSize: 0,
            } satisfies LayoutResult)
          : null,
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    expect(g.getNode(text.id)?.components.transform.y).toBe(20);
  });
});
