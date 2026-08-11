import type { FramePreset } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { createPresetFrame } from '@/features/editor/core/operations/createPresetFrame';
import { nodeSceneTarget } from '@/features/editor/core/selection/sceneSelection';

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
): Promise<void> {
  const { x: vpX, y: vpY, scale } = useViewportStore.getState();
  const centerX = (window.innerWidth / 2 - vpX) / scale;
  const centerY = (window.innerHeight / 2 - vpY) / scale;

  const result = await createPresetFrame({
    preset,
    position: { x: centerX - preset.width / 2, y: centerY - preset.height / 2 },
  });

  if (result.ok) {
    useSelectionStore.getState().select(nodeSceneTarget(result.data!.frameId));
    // Return to move so the inspector flips from the size list to the new
    // frame's properties. Without this the frame tool stays active and
    // `useInspectorContent` — which now ranks the tool above selection —
    // would keep showing presets forever.
    useToolStore.getState().setTool('move');
  }
}
