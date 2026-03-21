import { useCallback, useRef, useState } from 'react';
import { nanoid } from 'nanoid';
import type Konva from 'konva';
import { useToolStore } from '@/store/tools';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { DEFAULT_FRAME_STYLES, DEFAULT_FRAME_PROPERTIES } from '@/constants/nodes';
import type { FrameNode } from '@/types/nodes';
import { getCanvasPoint } from '../utils/getCanvasPoint';

export interface PreviewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DragState {
  startX: number;
  startY: number;
  isDragging: boolean;
}

export function useFrameCreation(stageRef: React.RefObject<Konva.Stage | null>) {
  const dragState = useRef<DragState | null>(null);
  const [previewRect, setPreviewRect] = useState<PreviewRect | null>(null);

  const handleMouseDown = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent>) => {
      const { activeTool, activeSubTools } = useToolStore.getState();
      if (activeTool !== 'frame' || activeSubTools.frame !== 'frame') return;

      // Only start creation on left click
      if (e.evt.button !== 0) return;

      const point = getCanvasPoint(stageRef.current);
      if (!point) return;

      dragState.current = {
        startX: point.x,
        startY: point.y,
        isDragging: true,
      };
    },
    [stageRef],
  );

  const handleMouseMove = useCallback(
    (_e: Konva.KonvaEventObject<MouseEvent>) => {
      if (!dragState.current?.isDragging) return;

      const point = getCanvasPoint(stageRef.current);
      if (!point) return;

      const { startX, startY } = dragState.current;
      setPreviewRect({
        x: Math.min(startX, point.x),
        y: Math.min(startY, point.y),
        width: Math.abs(point.x - startX),
        height: Math.abs(point.y - startY),
      });
    },
    [stageRef],
  );

  const handleMouseUp = useCallback(
    (_e: Konva.KonvaEventObject<MouseEvent>) => {
      if (!dragState.current?.isDragging) return;
      setPreviewRect(null);

      const point = getCanvasPoint(stageRef.current);
      if (!point) {
        dragState.current = null;
        return;
      }

      const { startX, startY } = dragState.current;
      dragState.current = null;

      // Calculate rect from drag
      const x = Math.min(startX, point.x);
      const y = Math.min(startY, point.y);
      const width = Math.abs(point.x - startX);
      const height = Math.abs(point.y - startY);

      // Minimum size to create (avoid accidental clicks)
      if (width < 2 && height < 2) return;

      const existingFrames = Array.from(useSceneStore.getState().nodes.values()).filter(
        (n) => n.type === 'frame',
      ).length;
      const name = `Frame ${existingFrames + 1}`;

      const id = nanoid();
      const node: FrameNode = {
        id,
        type: 'frame',
        name,
        parentId: null,
        childrenIds: [],
        x,
        y,
        width: Math.max(width, 1),
        height: Math.max(height, 1),
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        styles: structuredClone(DEFAULT_FRAME_STYLES),
        properties: { ...DEFAULT_FRAME_PROPERTIES },
      };

      useSceneStore.getState().addNode(node);
      useSelectionStore.getState().select(id);

      // Switch back to move tool after creation
      useToolStore.getState().setTool('move');
    },
    [stageRef],
  );

  return { handleMouseDown, handleMouseMove, handleMouseUp, previewRect };
}
