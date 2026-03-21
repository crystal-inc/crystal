import { useCallback, useEffect, useRef } from 'react';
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

export function useNodeInteraction(stageRef: React.RefObject<Konva.Stage | null>) {
  const moveState = useRef<MoveState | null>(null);

  const findNodeId = useCallback((target: Konva.Node): string | null => {
    // Walk up Konva tree to find a Group with a node ID in its name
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
        // Clicked on empty canvas — clear selection
        useSelectionStore.getState().clearSelection();
        return;
      }

      const node = useSceneStore.getState().getNode(nodeId);
      if (!node || node.locked) return;

      // Select the node
      if (e.evt.shiftKey) {
        useSelectionStore.getState().toggleSelect(nodeId);
      } else {
        useSelectionStore.getState().select(nodeId);
      }

      // Start moving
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
      if (!moveState.current) return;

      const point = getCanvasPoint(stageRef.current);
      if (!point) return;

      const { nodeId, startX, startY, nodeStartX, nodeStartY } = moveState.current;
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
    moveState.current = null;
  }, []);

  // Delete selected nodes on Delete/Backspace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        // Don't delete if user is typing in an input or contenteditable
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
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
  };
}
