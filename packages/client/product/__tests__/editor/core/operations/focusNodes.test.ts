import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitBoundsToViewport, type ViewportState } from '@repo/engine/geometry';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { focusNodes } from '@/features/editor/core/operations/interactive/focusNodes';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

/**
 * `focusNodes` resolves ids to a world rectangle and hands it to `focusBounds`. This pins the
 * delegation: the visible-rect offset is stated once, and a second copy that drifted from it would
 * show up here rather than as a viewport that centres content behind a panel.
 */
const realAnimateTo = useViewportStore.getState().animateTo;
let animated: ViewportState[] = [];
let doc: Awaited<ReturnType<typeof WorkspaceTesting.open>> | null = null;
let detachScene: (() => void) | null = null;

const box = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
  rotation: 0,
});

beforeEach(async () => {
  animated = [];
  useViewportStore.setState({
    animateTo: vi.fn((target: ViewportState) => {
      animated.push(target);
    }),
  });
  useCanvasViewportSizeStore.getState().setSize(1200, 800);
  useCanvasViewportSizeStore
    .getState()
    .setVisible({ x: 260, y: 40, width: 800, height: 600 }, { x: 260, y: 40, width: 800, height: 600 });
  doc = await WorkspaceTesting.open({
    workspaceId: `focus-nodes-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const first = createTestNode('rect');
  const second = createTestNode('rect');
  page.sceneGraph.addNode({
    ...first,
    id: 'a',
    components: { ...first.components, transform: box(0, 0, 200, 100) },
  });
  page.sceneGraph.addNode({
    ...second,
    id: 'b',
    components: { ...second.components, transform: box(400, 300, 200, 100) },
  });
  detachScene = attachSceneGraph(page.sceneGraph);
});

afterEach(async () => {
  detachScene?.();
  detachScene = null;
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  await doc?.destroy();
  doc = null;
  useViewportStore.setState({ animateTo: realAnimateTo });
  useViewportStore.getState().resetViewport();
  useCanvasViewportSizeStore.getState().setSize(0, 0);
  useCanvasViewportSizeStore
    .getState()
    .setVisible({ x: 0, y: 0, width: 0, height: 0 }, { x: 0, y: 0, width: 0, height: 0 });
});

describe('focusNodes', () => {
  it('frames the union of the given nodes through the shared bounds framing', () => {
    focusNodes(['a', 'b']);

    const fitted = fitBoundsToViewport(
      { x: 0, y: 0, width: 600, height: 400 },
      { width: 800, height: 600 },
    );
    expect(animated).toEqual([
      { x: fitted.x + 260, y: fitted.y + 40, scale: fitted.scale },
    ]);
  });
});

// There is deliberately no "does nothing for an empty id list" case. `getUnionWorldBounds` returns
// null for an empty list, so the early return in `focusNodes` is a redundant shortcut — a test for
// it survives deleting the very line it claims to cover, and a test nothing can kill is noise.
