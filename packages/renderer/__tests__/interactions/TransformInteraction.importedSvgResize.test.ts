/**
 * TransformInteraction: resizing an imported SVG by its handles scales its
 * artwork with the box.
 *
 * Every import path (drop, paste, web capture, an agent's `asset` op) builds the
 * SVG through `parseSvg` as a frame holding its paths. A frame reflows its
 * children by their constraints, so the box an SVG is drawn in must hand its
 * layers constraints that keep the artwork filling it.
 *
 * Fixture: a 385×91 wordmark of nine filled paths (no groups, no viewBox
 * offset), the shape of a typical exported logo.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { parseSvg } from '@repo/engine/svg-import';
import { insertAtWorldPoint } from '@repo/engine/operations';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import { computeSubPathsBounds } from '@repo/engine/paths';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';

const WORDMARK = readFileSync(
  resolve(import.meta.dirname, '../fixtures/svg/wordmark.svg'),
  'utf8',
);

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function makeCtx(graph: Graph, selectedIds: Set<string>) {
  const commit = vi.fn(async (_label: string, fn: (scene: Graph) => void) =>
    fn(graph),
  );
  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    commit,
    commitEphemeral: vi.fn((fn: () => void) => fn()),
  });
  let presence: unknown = null;
  return {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => presence,
      getRemotePresences: () => new Map(),
      setLocalPresence: (p: unknown) => {
        presence = p;
      },
    },
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;
}

const RECT = { left: 0, top: 0 } as DOMRect;
function ptr(type: string, x: number, y: number, shiftKey = false) {
  return {
    clientX: x,
    clientY: y,
    shiftKey,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

async function drag(
  ctx: SharedEngineContext,
  from: { x: number; y: number },
  to: { x: number; y: number },
  shiftKey = false,
) {
  const t = new TransformInteraction(ctx);
  t.onPointerDown(ptr('pointerdown', from.x, from.y), from, RECT);
  t.onPointerMove(ptr('pointermove', to.x, to.y, shiftKey), to, RECT);
  await t.onPointerUp(ptr('pointerup', to.x, to.y, shiftKey));
}

/** Import the wordmark the way drop/paste do, at world (`x`, `y`). */
async function importWordmark(
  graph: Graph,
  x = 0,
  y = 0,
  svg = WORDMARK,
): Promise<string> {
  const { tree } = await parseSvg(svg);
  return insertAtWorldPoint(graph, tree, x, y);
}

/**
 * Union of the drawn path geometry in the SVG frame's own space: each path's
 * local vertex bounds offset by its position (and its groups' positions).
 */
function artworkBounds(graph: Graph, frameId: string) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const visit = (parentId: string, ox: number, oy: number): void => {
    for (const id of graph.getChildIds(parentId)) {
      const node = graph.getNode(id)!;
      const t = node.components.transform;
      if (!node.components.path) {
        visit(id, ox + t.x, oy + t.y);
        continue;
      }
      const b = computeSubPathsBounds(node.components.path.subPaths);
      minX = Math.min(minX, ox + t.x + b.minX);
      minY = Math.min(minY, oy + t.y + b.minY);
      maxX = Math.max(maxX, ox + t.x + b.maxX);
      maxY = Math.max(maxY, oy + t.y + b.maxY);
    }
  };
  visit(frameId, 0, 0);
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

describe('TransformInteraction: an imported SVG resized by its handles', () => {
  it('scales the artwork with a corner drag', async () => {
    const graph = createStandaloneSceneGraph();
    const svg = await importWordmark(graph);
    const before = artworkBounds(graph, svg);
    expect(graph.getNode(svg)!.components.transform).toMatchObject({
      width: 385,
      height: 91,
    });

    await drag(
      makeCtx(graph, new Set([svg])),
      { x: 385, y: 91 },
      { x: 770, y: 182 },
    );

    expect(graph.getNode(svg)!.components.transform).toMatchObject({
      width: 770,
      height: 182,
    });
    const after = artworkBounds(graph, svg);
    expect(after.minX).toBeCloseTo(before.minX * 2, 0);
    expect(after.minY).toBeCloseTo(before.minY * 2, 0);
    expect(after.width).toBeCloseTo(before.width * 2, 0);
    expect(after.height).toBeCloseTo(before.height * 2, 0);
  });

  it('stretches the artwork on one axis with an edge drag', async () => {
    const graph = createStandaloneSceneGraph();
    const svg = await importWordmark(graph);
    const before = artworkBounds(graph, svg);

    await drag(
      makeCtx(graph, new Set([svg])),
      { x: 385, y: 45.5 },
      { x: 192.5, y: 45.5 },
    );

    const box = graph.getNode(svg)!.components.transform;
    expect(box.width).toBeCloseTo(192.5, -1);
    const after = artworkBounds(graph, svg);
    expect(after.width).toBeCloseTo((before.width * box.width) / 385, 0);
    expect(after.height).toBeCloseTo(before.height, 0);
  });

  it('scales the artwork proportionally with Shift', async () => {
    const graph = createStandaloneSceneGraph();
    const svg = await importWordmark(graph);
    const before = artworkBounds(graph, svg);

    await drag(
      makeCtx(graph, new Set([svg])),
      { x: 385, y: 91 },
      { x: 770, y: 100 },
      true,
    );

    const box = graph.getNode(svg)!.components.transform;
    expect(box.width / box.height).toBeCloseTo(385 / 91, 1);
    const after = artworkBounds(graph, svg);
    expect(after.width / before.width).toBeCloseTo(box.width / 385, 1);
    expect(after.height / before.height).toBeCloseTo(box.height / 91, 1);
  });

  it('scales the artwork when the SVG sits inside a frame', async () => {
    const graph = createStandaloneSceneGraph();
    const parent: BaseNode = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 1000, height: 600, rotation: 0 },
      }),
      id: 'page-frame',
    };
    graph.addNode(parent);
    const svg = await importWordmark(graph, 100, 100);
    expect(graph.getNode(svg)!.parentId).toBe('page-frame');
    const before = artworkBounds(graph, svg);

    await drag(
      makeCtx(graph, new Set([svg])),
      { x: 485, y: 191 },
      { x: 870, y: 282 },
    );

    expect(graph.getNode(svg)!.components.transform).toMatchObject({
      width: 770,
      height: 182,
    });
    const after = artworkBounds(graph, svg);
    expect(after.width).toBeCloseTo(before.width * 2, 0);
    expect(after.height).toBeCloseTo(before.height * 2, 0);
  });

  it('scales artwork nested in groups', async () => {
    const graph = createStandaloneSceneGraph();
    const svg = await importWordmark(
      graph,
      0,
      0,
      '<svg width="100" height="50" viewBox="0 0 100 50"><g><path d="M10 10H40V40H10Z"/><g><path d="M60 5H90V45H60Z"/></g></g></svg>',
    );
    const before = artworkBounds(graph, svg);

    await drag(
      makeCtx(graph, new Set([svg])),
      { x: 100, y: 50 },
      { x: 200, y: 100 },
    );

    const after = artworkBounds(graph, svg);
    expect(after.minX).toBeCloseTo(before.minX * 2, 0);
    expect(after.minY).toBeCloseTo(before.minY * 2, 0);
    expect(after.width).toBeCloseTo(before.width * 2, 0);
    expect(after.height).toBeCloseTo(before.height * 2, 0);
  });

  it('scales each imported SVG when several are resized together, in one commit', async () => {
    const graph = createStandaloneSceneGraph();
    const nested =
      '<svg width="100" height="50" viewBox="0 0 100 50"><g><path d="M10 10H40V40H10Z"/><g><path d="M60 5H90V45H60Z"/></g></g></svg>';
    const a = await importWordmark(graph, 0, 0, nested);
    const b = await importWordmark(graph, 0, 100, nested);
    const before = artworkBounds(graph, a);
    const ctx = makeCtx(graph, new Set([a, b]));

    await drag(ctx, { x: 100, y: 150 }, { x: 200, y: 300 });

    expect(
      (ctx.state.commit as ReturnType<typeof vi.fn>).mock.calls,
    ).toHaveLength(1);
    for (const id of [a, b]) {
      const box = graph.getNode(id)!.components.transform;
      expect([box.width, box.height]).toEqual([200, 100]);
      const after = artworkBounds(graph, id);
      expect(after.width).toBeCloseTo(before.width * 2, 0);
      expect(after.height).toBeCloseTo(before.height * 2, 0);
    }
  });
});
