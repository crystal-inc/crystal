import { describe, expect, it, vi } from "vitest";
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_LAYOUT_CONFIG } from "@repo/engine/layout";
import { LocalScene } from "@repo/engine/scene";
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { CanvasStateProvider } from "../../src/types";
import { LayoutLiveEditSession } from "../../src/systems/SceneGeometryProjection";

function setup() {
  const graph = createStandaloneSceneGraph();
  const frame = createNode("frame", {
    transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    children: {
      layout: {
        ...DEFAULT_LAYOUT_CONFIG,
        mode: "horizontal",
        gap: 8,
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        widthSizing: "fixed",
        heightSizing: "fixed",
      },
    },
  });
  graph.addNode(frame);
  const first = createNode("rect", {
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
  const second = createNode("rect", {
    transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
  });
  graph.addNode(first, frame.id);
  graph.addNode(second, frame.id);
  const localScene = new LocalScene(graph);
  const listeners = new Set<() => void>();
  const commit = vi.fn(
    async (_label: string, action: (scene: typeof graph) => void) =>
      action(graph),
  );
  const state = {
    getGraph: () => graph,
    commit,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CanvasStateProvider;
  const notify = () => listeners.forEach((listener) => listener());
  return { graph, frame, first, second, localScene, state, commit, notify };
}

describe("LayoutLiveEditSession", () => {
  it("reflows through the effective view without graph writes and commits the matching plan once", async () => {
    const { graph, frame, second, localScene, state, commit } = setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      owner: Symbol("layout"),
    });
    session.begin();
    session.preview([{ id: frame.id, layout: { gap: 20 } }]);

    expect(graph.getNode(frame.id)?.components.children?.layout?.gap).toBe(8);
    expect(graph.getNode(second.id)?.components.transform.x).toBe(18);
    expect(
      localScene.getEffectiveNode(frame.id)?.components.children?.layout?.gap,
    ).toBe(20);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      30,
    );

    await session.commit("Edit gap");

    expect(commit).toHaveBeenCalledTimes(1);
    expect(graph.getNode(frame.id)?.components.children?.layout?.gap).toBe(20);
    expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
    expect(localScene.isEmpty()).toBe(true);
  });

  it("recomputes from the latest canonical node and preserves a remote layout-field update", async () => {
    const { graph, frame, first, localScene, state, notify } = setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      owner: Symbol("layout"),
    });
    session.begin();
    session.preview([{ id: frame.id, layout: { gap: 20 } }]);

    graph.updateComponent(frame.id, "children", {
      layout: {
        ...graph.getNode(frame.id)!.components.children!.layout!,
        paddingTop: 7,
      },
    });
    notify();

    expect(
      localScene.getEffectiveNode(frame.id)?.components.children?.layout,
    ).toMatchObject({ gap: 20, paddingTop: 7 });
    expect(localScene.getEffectiveNode(first.id)?.components.transform.y).toBe(
      7,
    );
    await session.commit("Edit gap");

    expect(graph.getNode(frame.id)?.components.children?.layout).toMatchObject({
      gap: 20,
      paddingTop: 7,
    });
  });

  it("cleans every source and derived override on cancel", () => {
    const { frame, second, localScene, state } = setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      owner: Symbol("layout"),
    });
    session.begin();
    session.preview([{ id: frame.id, layout: { gap: 20 } }]);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      30,
    );

    session.cancel();

    expect(localScene.isEmpty()).toBe(true);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      18,
    );
  });

  it("cancels without an empty commit when every edited target is deleted", async () => {
    const { graph, frame, localScene, state, commit, notify } = setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      owner: Symbol("layout"),
    });
    session.begin();
    session.preview([{ id: frame.id, layout: { gap: 20 } }]);

    graph.removeNode(frame.id);
    notify();
    await session.commit("Edit gap");

    expect(localScene.isEmpty()).toBe(true);
    expect(commit).not.toHaveBeenCalled();
  });

  it("previews the complete geometry pipeline for a fill group", () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode("frame", {
      transform: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
      children: {
        layout: {
          ...DEFAULT_LAYOUT_CONFIG,
          mode: "horizontal",
          widthSizing: "fixed",
          heightSizing: "fixed",
          paddingTop: 0,
          paddingRight: 0,
          paddingBottom: 0,
          paddingLeft: 0,
          gap: 0,
        },
      },
    });
    const group = createNode("group", {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      layoutChild: {
        sizingAlongPrimary: "fill",
        sizingAlongCross: "fixed",
        isAbsolute: false,
      },
    });
    const first = createNode("rect", {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    });
    const second = createNode("rect", {
      transform: { x: 60, y: 0, width: 40, height: 40, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(group, frame.id);
    graph.addNode(first, group.id);
    graph.addNode(second, group.id);
    const localScene = new LocalScene(graph);
    const state = {
      getGraph: () => graph,
      commit: vi.fn(),
      subscribe: () => () => {},
    } as unknown as CanvasStateProvider;
    const session = new LayoutLiveEditSession({ state, localScene });
    session.begin();

    session.preview([
      {
        id: frame.id,
        layout: { paddingLeft: 50, paddingRight: 50 },
      },
    ]);

    expect(
      localScene.getEffectiveNode(group.id)?.components.transform.width,
    ).toBe(200);
    expect(
      localScene.getEffectiveNode(first.id)?.components.transform.width,
    ).toBe(80);
    expect(
      localScene.getEffectiveNode(second.id)?.components.transform,
    ).toMatchObject({ x: 120, width: 80 });
    expect(graph.getNode(first.id)?.components.transform.width).toBe(40);
    session.cancel();
  });
});
