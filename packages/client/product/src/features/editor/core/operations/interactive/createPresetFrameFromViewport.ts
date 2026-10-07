import { getCurrentDoc } from '../../engine/currentDoc';
import { useSceneStore } from '../../stores/scene';
import { findScenePage } from '../../engine/scenePage';
import { captureSelectionSnapshot } from '../../workspace/captureSelection';
import { submitWorkspaceCommand } from '../../workspace/workspaceActions';
import type { CanvasSession } from '../../workspace/canvasSession';
import { getCanvasVisibleRect } from '../../stores/canvasViewportSize';
import type { FramePreset } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { createPresetFrame } from '@/features/editor/core/operations/createPresetFrame';
import { nodeSceneTarget } from '@repo/engine/scene';

/**
 * Interactive "Add preset frame" — reads viewport for placement, delegates to
 * the canonical `createPresetFrame` surface op, then selects the new frame.
 * Called from the properties panel preset grid.
 *
 * For programmatic use (AI bridge, tests), call
 * `createPresetFrame({ preset, position })` directly with an explicit world
 * position.
 */
export async function createPresetFrameFromViewport(
  preset: FramePreset,
  canvas?: CanvasSession,
): Promise<void> {
  const ports = canvas?.binding.state;
  const doc = canvas?.document ?? getCurrentDoc();
  if (!doc) return;
  const graph = canvas
    ? canvas.binding.getPage()?.sceneGraph
    : useSceneStore.getState().graph;
  if (!graph) return;
  const page = findScenePage(doc, graph);
  if (!page) return;
  const selection = (ports?.selection ?? useSelectionStore).getState();
  const context = {
    doc,
    graph,
    page,
    captureSelection: () => captureSelectionSnapshot(selection),
  };
  const visible = getCanvasVisibleRect(ports?.viewportSize);
  const {
    x: vpX,
    y: vpY,
    scale,
  } = (ports?.viewport ?? useViewportStore).getState();
  const centerX =
    ((visible.width > 0
      ? visible.x + visible.width / 2
      : window.innerWidth / 2) -
      vpX) /
    scale;
  const centerY =
    ((visible.height > 0
      ? visible.y + visible.height / 2
      : window.innerHeight / 2) -
      vpY) /
    scale;

  const result = await submitWorkspaceCommand(doc, () =>
    createPresetFrame(
      {
        preset,
        position: {
          x: centerX - preset.width / 2,
          y: centerY - preset.height / 2,
        },
      },
      context,
    ),
  );

  if (
    result.ok &&
    (!canvas ||
      (canvas.binding.isCurrent() && canvas.binding.getPage() === page))
  ) {
    (ports?.selection ?? useSelectionStore)
      .getState()
      .select(nodeSceneTarget(result.data!.frameId));
    // Return to move so the inspector flips from the size list to the new
    // frame's properties. Without this the frame tool stays active and
    // `useInspectorContent` — which now ranks the tool above selection —
    // would keep showing presets forever.
    useToolStore.getState().setTool('move');
  }
}
