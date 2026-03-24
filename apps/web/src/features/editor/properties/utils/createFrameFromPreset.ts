import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { useSelectionStore } from '@/features/editor/scene/stores/selection';
import { useViewportStore } from '@/features/editor/shared/stores/viewport';
import { createNode } from '@repo/engine/nodes';
import type { FramePreset } from '@repo/engine/nodes';

export function createFrameFromPreset(preset: FramePreset): void {
  const { x: vpX, y: vpY, scale } = useViewportStore.getState();
  const centerX = (window.innerWidth / 2 - vpX) / scale;
  const centerY = (window.innerHeight / 2 - vpY) / scale;

  const existing = Array.from(useSceneStore.getState().getAllNodes().values())
    .filter((n) => n.type === 'frame').length;

  const node = createNode('frame', {
    x: centerX - preset.width / 2,
    y: centerY - preset.height / 2,
    width: preset.width,
    height: preset.height,
  });
  const named = { ...node, name: `${preset.name} ${existing + 1}` };

  useSceneStore.getState().addNode(named);
  useSelectionStore.getState().select(named.id);
}
