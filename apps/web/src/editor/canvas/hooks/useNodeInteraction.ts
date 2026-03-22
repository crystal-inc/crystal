import { useCallback, useEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useToolStore } from '@/store/tools';
import { getCanvasPoint } from '../utils/getCanvasPoint';

interface MoveState {
  nodeId: string;
  startX: number;
  startY: number;
  nodeStartX: number;
  nodeStartY: number;
}

interface MarqueeState {
  startX: number;
  startY: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function useNodeInteraction(
  stageRef: React.RefObject<Konva.Stage | null>,
) {
  const moveState = useRef<MoveState | null>(null);
  const marqueeStart = useRef<{ x: number; y: number } | null>(null);
  const [marquee, setMarquee] = useState<MarqueeState | null>(null);
  const shiftOnMarquee = useRef(false);

  const findNodeId = useCallback((target: Konva.Node): string | null => {
    let current: Konva.Node | null = target;
    while (current && current !== current.getStage()) {
      const name = current.name();
      if (name?.startsWith('node-')) {
        return name.slice(5);
      }
      current = current.parent;
    }
    return null;
  }, []);

  const handleMouseDown = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent>) => {
      const { activeTool } = useToolStore.getState();
      if (activeTool !== 'move') return;
      if (e.evt.button !== 0) return;

      const nodeId = findNodeId(e.target);

      if (!nodeId) {
        // Start marquee selection on empty canvas
        const point = getCanvasPoint(stageRef.current);
        if (!point) return;

        if (!e.evt.shiftKey) {
          useSelectionStore.getState().clearSelection();
        }
        shiftOnMarquee.current = e.evt.shiftKey;
        marqueeStart.current = { x: point.x, y: point.y };
        return;
      }

      const node = useSceneStore.getState().getNode(nodeId);
      if (!node || node.locked) return;

      if (e.evt.shiftKey) {
        useSelectionStore.getState().toggleSelect(nodeId);
      } else {
        useSelectionStore.getState().select(nodeId);
      }

      const point = getCanvasPoint(stageRef.current);
      if (!point) return;

      moveState.current = {
        nodeId,
        startX: point.x,
        startY: point.y,
        nodeStartX: node.x,
        nodeStartY: node.y,
      };
    },
    [findNodeId, stageRef],
  );

  const handleMouseMove = useCallback(
    (_e: Konva.KonvaEventObject<MouseEvent>) => {
      if (marqueeStart.current) {
        const point = getCanvasPoint(stageRef.current);
        if (!point) return;

        const { x: sx, y: sy } = marqueeStart.current;
        setMarquee({
          startX: sx,
          startY: sy,
          x: Math.min(sx, point.x),
          y: Math.min(sy, point.y),
          width: Math.abs(point.x - sx),
          height: Math.abs(point.y - sy),
        });
        return;
      }

      if (!moveState.current) return;

      const point = getCanvasPoint(stageRef.current);
      if (!point) return;

      const { nodeId, startX, startY, nodeStartX, nodeStartY } =
        moveState.current;
      const dx = point.x - startX;
      const dy = point.y - startY;

      useSceneStore.getState().updateNode(nodeId, {
        x: nodeStartX + dx,
        y: nodeStartY + dy,
      });
    },
    [stageRef],
  );

  const handleMouseUp = useCallback(() => {
    if (marqueeStart.current && marquee) {
      const { x: mx, y: my, width: mw, height: mh } = marquee;

      if (mw > 2 || mh > 2) {
        const { nodes, rootIds } = useSceneStore.getState();
        const ids: string[] = [];

        for (const rootId of rootIds) {
          const node = nodes.get(rootId);
          if (!node || node.locked) continue;

          // Intersection check (any overlap)
          if (
            node.x + node.width > mx &&
            node.x < mx + mw &&
            node.y + node.height > my &&
            node.y < my + mh
          ) {
            ids.push(node.id);
          }
        }

        if (ids.length > 0) {
          if (shiftOnMarquee.current) {
            useSelectionStore.getState().selectMultiple(ids);
          } else {
            useSelectionStore.getState().selectMultiple(ids);
          }
        }
      }

      marqueeStart.current = null;
      shiftOnMarquee.current = false;
      setMarquee(null);
      return;
    }

    moveState.current = null;
  }, [marquee]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement
        )
          return;
        if ((e.target as HTMLElement).isContentEditable) return;

        const { selectedIds } = useSelectionStore.getState();
        if (selectedIds.size === 0) return;

        for (const id of selectedIds) {
          useSceneStore.getState().removeNode(id);
        }
        useSelectionStore.getState().clearSelection();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return {
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    marquee,
  };
}
