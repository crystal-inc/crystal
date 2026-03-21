import { useCallback, useRef, useState } from 'react';
import { nanoid } from 'nanoid';
import type Konva from 'konva';
import { useToolStore } from '@/store/tools';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import {
  DEFAULT_FRAME_STYLES,
  DEFAULT_FRAME_PROPERTIES,
  DEFAULT_RECT_STYLES,
  DEFAULT_RECT_PROPERTIES,
  DEFAULT_ELLIPSE_STYLES,
  DEFAULT_ELLIPSE_PROPERTIES,
  DEFAULT_TEXT_STYLES,
  DEFAULT_TEXT_PROPERTIES,
  DEFAULT_LINE_STYLES,
  DEFAULT_LINE_PROPERTIES,
  DEFAULT_ARROW_STYLES,
  DEFAULT_ARROW_PROPERTIES,
} from '@/constants/elementDefaults';
import type { SceneNode, NodeType } from '@/types/nodes';
import { getCanvasPoint } from '../utils/getCanvasPoint';

type CreationMode = 'drag' | 'click' | 'point-to-point';

interface ElementConfig {
  mode: CreationMode;
  nodeType: NodeType;
  label: string;
  createNode: (geometry: { x: number; y: number; width: number; height: number; endX?: number; endY?: number }) => SceneNode;
  minSize?: number;
}

function countNodesByType(type: NodeType): number {
  return Array.from(useSceneStore.getState().nodes.values()).filter((n) => n.type === type).length;
}

function getElementConfig(): ElementConfig | null {
  const { activeTool, activeSubTools } = useToolStore.getState();

  if (activeTool === 'frame' && activeSubTools.frame === 'frame') {
    return {
      mode: 'drag',
      nodeType: 'frame',
      label: 'Frame',
      minSize: 2,
      createNode: ({ x, y, width, height }) => ({
        id: nanoid(),
        type: 'frame',
        name: `Frame ${countNodesByType('frame') + 1}`,
        parentId: null,
        childrenIds: [],
        x, y,
        width: Math.max(width, 1),
        height: Math.max(height, 1),
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        styles: structuredClone(DEFAULT_FRAME_STYLES),
        properties: { ...DEFAULT_FRAME_PROPERTIES },
      }),
    };
  }

  if (activeTool === 'shapes') {
    const sub = activeSubTools.shapes ?? 'rectangle';

    if (sub === 'rectangle') {
      return {
        mode: 'drag',
        nodeType: 'rect',
        label: 'Rectangle',
        minSize: 2,
        createNode: ({ x, y, width, height }) => ({
          id: nanoid(),
          type: 'rect',
          name: `Rectangle ${countNodesByType('rect') + 1}`,
          parentId: null,
          childrenIds: [],
          x, y,
          width: Math.max(width, 1),
          height: Math.max(height, 1),
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          styles: structuredClone(DEFAULT_RECT_STYLES),
          properties: { ...DEFAULT_RECT_PROPERTIES },
        }),
      };
    }

    if (sub === 'ellipse') {
      return {
        mode: 'drag',
        nodeType: 'ellipse',
        label: 'Ellipse',
        minSize: 2,
        createNode: ({ x, y, width, height }) => ({
          id: nanoid(),
          type: 'ellipse',
          name: `Ellipse ${countNodesByType('ellipse') + 1}`,
          parentId: null,
          childrenIds: [],
          x, y,
          width: Math.max(width, 1),
          height: Math.max(height, 1),
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          styles: structuredClone(DEFAULT_ELLIPSE_STYLES),
          properties: { ...DEFAULT_ELLIPSE_PROPERTIES },
        }),
      };
    }

    if (sub === 'line') {
      return {
        mode: 'point-to-point',
        nodeType: 'line',
        label: 'Line',
        minSize: 2,
        createNode: ({ x, y, endX, endY }) => {
          const dx = (endX ?? x + 100) - x;
          const dy = (endY ?? y) - y;
          return {
            id: nanoid(),
            type: 'line',
            name: `Line ${countNodesByType('line') + 1}`,
            parentId: null,
            childrenIds: [],
            x, y,
            width: Math.abs(dx),
            height: Math.abs(dy),
            rotation: 0,
            opacity: 1,
            visible: true,
            locked: false,
            styles: structuredClone(DEFAULT_LINE_STYLES),
            properties: { ...DEFAULT_LINE_PROPERTIES, points: [[0, 0], [dx, dy]] },
          };
        },
      };
    }

    if (sub === 'arrow') {
      return {
        mode: 'point-to-point',
        nodeType: 'arrow',
        label: 'Arrow',
        minSize: 2,
        createNode: ({ x, y, endX, endY }) => {
          const dx = (endX ?? x + 100) - x;
          const dy = (endY ?? y) - y;
          return {
            id: nanoid(),
            type: 'arrow',
            name: `Arrow ${countNodesByType('arrow') + 1}`,
            parentId: null,
            childrenIds: [],
            x, y,
            width: Math.abs(dx),
            height: Math.abs(dy),
            rotation: 0,
            opacity: 1,
            visible: true,
            locked: false,
            styles: structuredClone(DEFAULT_ARROW_STYLES),
            properties: { ...DEFAULT_ARROW_PROPERTIES, points: [[0, 0], [dx, dy]] },
          };
        },
      };
    }
  }

  if (activeTool === 'text') {
    return {
      mode: 'click',
      nodeType: 'text',
      label: 'Text',
      createNode: ({ x, y }) => ({
        id: nanoid(),
        type: 'text',
        name: `Text ${countNodesByType('text') + 1}`,
        parentId: null,
        childrenIds: [],
        x, y,
        width: 0,
        height: 0,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        styles: structuredClone(DEFAULT_TEXT_STYLES),
        properties: { ...DEFAULT_TEXT_PROPERTIES },
      }),
    };
  }

  return null;
}

export interface CreationPreviewState {
  mode: CreationMode;
  nodeType: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  endX: number;
  endY: number;
}

interface DragState {
  startX: number;
  startY: number;
  isDragging: boolean;
  config: ElementConfig;
}

export function useElementCreation(stageRef: React.RefObject<Konva.Stage | null>) {
  const dragState = useRef<DragState | null>(null);
  const [preview, setPreview] = useState<CreationPreviewState | null>(null);

  const handleMouseDown = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent>) => {
      const config = getElementConfig();
      if (!config) return;

      if (e.evt.button !== 0) return;

      const point = getCanvasPoint(stageRef.current);
      if (!point) return;

      // Click-to-place: create immediately on mousedown
      if (config.mode === 'click') {
        const node = config.createNode({ x: point.x, y: point.y, width: 0, height: 0 });
        useSceneStore.getState().addNode(node);
        useSelectionStore.getState().select(node.id);
        useToolStore.getState().setTool('move');
        return;
      }

      // Drag or point-to-point: start tracking
      dragState.current = {
        startX: point.x,
        startY: point.y,
        isDragging: true,
        config,
      };
    },
    [stageRef],
  );

  const handleMouseMove = useCallback(
    (_e: Konva.KonvaEventObject<MouseEvent>) => {
      if (!dragState.current?.isDragging) return;

      const point = getCanvasPoint(stageRef.current);
      if (!point) return;

      const { startX, startY, config } = dragState.current;

      if (config.mode === 'drag') {
        setPreview({
          mode: 'drag',
          nodeType: config.nodeType,
          x: Math.min(startX, point.x),
          y: Math.min(startY, point.y),
          width: Math.abs(point.x - startX),
          height: Math.abs(point.y - startY),
          endX: point.x,
          endY: point.y,
        });
      } else if (config.mode === 'point-to-point') {
        setPreview({
          mode: 'point-to-point',
          nodeType: config.nodeType,
          x: startX,
          y: startY,
          width: Math.abs(point.x - startX),
          height: Math.abs(point.y - startY),
          endX: point.x,
          endY: point.y,
        });
      }
    },
    [stageRef],
  );

  const handleMouseUp = useCallback(
    (_e: Konva.KonvaEventObject<MouseEvent>) => {
      if (!dragState.current?.isDragging) return;
      setPreview(null);

      const point = getCanvasPoint(stageRef.current);
      if (!point) {
        dragState.current = null;
        return;
      }

      const { startX, startY, config } = dragState.current;
      dragState.current = null;

      const minSize = config.minSize ?? 2;

      if (config.mode === 'drag') {
        const x = Math.min(startX, point.x);
        const y = Math.min(startY, point.y);
        const width = Math.abs(point.x - startX);
        const height = Math.abs(point.y - startY);

        if (width < minSize && height < minSize) return;

        const node = config.createNode({ x, y, width, height });
        useSceneStore.getState().addNode(node);
        useSelectionStore.getState().select(node.id);
      } else if (config.mode === 'point-to-point') {
        const dx = point.x - startX;
        const dy = point.y - startY;

        if (Math.abs(dx) < minSize && Math.abs(dy) < minSize) return;

        const node = config.createNode({ x: startX, y: startY, width: Math.abs(dx), height: Math.abs(dy), endX: point.x, endY: point.y });
        useSceneStore.getState().addNode(node);
        useSelectionStore.getState().select(node.id);
      }

      useToolStore.getState().setTool('move');
    },
    [stageRef],
  );

  return { handleMouseDown, handleMouseMove, handleMouseUp, preview };
}
