import { nanoid } from 'nanoid';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useViewportStore } from '@/store/viewport';
import { DEFAULT_FRAME_STYLES, DEFAULT_FRAME_PROPERTIES } from '@/constants/nodes';
import { PANEL_WIDTH } from '@/constants/canvas';
import type { FrameNode } from '@/types/nodes';

export function createFrameFromPreset(width: number, height: number) {
  const { x: vx, y: vy, scale } = useViewportStore.getState();
  const canvasWidth = window.innerWidth - PANEL_WIDTH;
  const centerX = (-vx + canvasWidth / 2) / scale - width / 2;
  const centerY = (-vy + window.innerHeight / 2) / scale - height / 2;

  const existingFrames = Array.from(useSceneStore.getState().nodes.values())
    .filter((n) => n.type === 'frame').length;

  const id = nanoid();
  const node: FrameNode = {
    id,
    type: 'frame',
    name: `Frame ${existingFrames + 1}`,
    parentId: null,
    childrenIds: [],
    x: Math.round(centerX),
    y: Math.round(centerY),
    width,
    height,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    styles: structuredClone(DEFAULT_FRAME_STYLES),
    properties: { ...DEFAULT_FRAME_PROPERTIES },
  };

  useSceneStore.getState().addNode(node);
  useSelectionStore.getState().select(id);
}
