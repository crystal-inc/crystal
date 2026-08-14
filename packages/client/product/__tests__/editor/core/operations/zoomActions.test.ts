import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextZoomLevel, zoomViewportToPoint } from '@repo/engine/geometry';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { focusNodes } from '@/features/editor/core/operations/interactive';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTargets } from '@repo/engine/scene';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  fitCanvas,
  fitSelection,
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';

import { createTestNode } from '@repo/engine/testing';

vi.mock('@/features/editor/core/operations/interactive', () => ({
  focusNodes: vi.fn(),
}));

describe('zoom actions', () => {
  let doc: Awaited<ReturnType<typeof WorkspaceTesting.open>> | null = null;
  let detachScene: (() => void) | null = null;

  const resetEditorState = () => {
    useViewportStore.getState().resetViewport();
    useCanvasViewportSizeStore.getState().setSize(0, 0);
    useSelectionStore.getState().clearSelection();
    vi.mocked(focusNodes).mockReset();
  };

  const viewport = () => {
    const { x, y, scale } = useViewportStore.getState();
    return { x, y, scale };
  };

  beforeEach(async () => {
    doc = null;
    detachScene = null;
    resetEditorState();
    const openedDoc = await WorkspaceTesting.open({
      workspaceId: `zoom-actions-${crypto.randomUUID()}`,
    });
    doc = openedDoc;
    const page = openedDoc.getPages()[0]!;
    page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'root-a' });
    page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'root-b' });
    detachScene = attachSceneGraph(page.sceneGraph);
  });

  afterEach(async () => {
    try {
      if (detachScene) detachScene();
    } finally {
      try {
        useSceneStore.setState({
          graph: null,
          version: 0,
          structuralVersion: 0,
        });
        if (doc) await doc.destroy();
      } finally {
        detachScene = null;
        doc = null;
        resetEditorState();
      }
    }
  });

  it('zooms in around the canvas centre using the next discrete level', () => {
    useCanvasViewportSizeStore.getState().setSize(800, 600);
    useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
    const before = viewport();

    zoomIn();

    expect(viewport()).toEqual(
      zoomViewportToPoint(before, 400, 300, nextZoomLevel(1.25, 1)),
    );
  });

  it('zooms out around the canvas centre using the previous discrete level', () => {
    useCanvasViewportSizeStore.getState().setSize(800, 600);
    useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
    const before = viewport();

    zoomOut();

    expect(viewport()).toEqual(
      zoomViewportToPoint(before, 400, 300, nextZoomLevel(1.25, -1)),
    );
  });

  it('zooms to 100% while preserving the canvas-centre world point', () => {
    useCanvasViewportSizeStore.getState().setSize(800, 600);
    useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
    const before = viewport();

    zoomTo100();

    expect(viewport()).toEqual(zoomViewportToPoint(before, 400, 300, 1));
  });

  it.each([
    { width: 0, height: 600 },
    { width: 800, height: 0 },
  ])(
    'does not change the viewport when the canvas is unmeasured ($width×$height)',
    ({ width, height }) => {
      useCanvasViewportSizeStore.getState().setSize(width, height);

      for (const action of [zoomIn, zoomOut, zoomTo100]) {
        useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
        const before = viewport();

        action();

        expect(viewport()).toEqual(before);
      }
    },
  );

  it('fits the active scene roots', () => {
    fitCanvas();

    expect(focusNodes).toHaveBeenCalledWith(['root-a', 'root-b']);
  });

  it('fits the current selection', () => {
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['root-b', 'root-a']));

    fitSelection();

    expect(focusNodes).toHaveBeenCalledWith(['root-b', 'root-a']);
  });
});
