import type { FramePreset } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { createFrameWithPreset } from '@/features/editor/core/operations/createFrameWithPreset';

/**
 * Interactive "Add preset frame" — reads viewport for placement, delegates to
 * `createFrameWithPreset` surface op, then selects the new frame. Called from
 * the properties panel preset grid.
 *
 * For programmatic use (AI bridge, tests), call `createFrameWithPreset({ preset, position })`
 * directly with an explicit world position.
 */
export async function createFrameFromPreset(preset: FramePreset): Promise<void> {
  const { x: vpX, y: vpY, scale } = useViewportStore.getState();
  const centerX = (window.innerWidth / 2 - vpX) / scale;
  const centerY = (window.innerHeight / 2 - vpY) / scale;

  const result = await createFrameWithPreset({
    preset,
    position: { x: centerX - preset.width / 2, y: centerY - preset.height / 2 },
  });

  if (result.ok) {
    useSelectionStore.getState().select(result.data!.frameId);
  }
}
