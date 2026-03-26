/**
 * Handles global keyboard shortcuts while the canvas is active.
 *
 * Currently handles:
 * - Delete / Backspace — removes all selected nodes and clears their locks.
 *
 * Input fields (input, textarea, select) are ignored so typing doesn't
 * accidentally delete nodes.
 */
import { createNode, hasComponent } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import {
  booleanUnion, booleanSubtract, booleanIntersect, booleanExclude,
  rectToSubPath, ellipseToSubPath, lineToSubPath,
} from '@repo/engine/paths';
import type { SubPath } from '@repo/engine/nodes';

import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';

export class KeyboardHandler extends BaseInputHandler {
  readonly name = 'keyboard';
  readonly priority = 0;

  private unsubscribe?: () => void;

  isActiveInMode(_mode: InteractionMode): boolean { return true; }
  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean { return false; }
  onPointerDown(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  init(context: EngineContext): void {
    super.init(context);

    this.unsubscribe = context.keyboard.onKeydown((e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const { selectedIds } = context.state.getSelection();
        if (selectedIds.size > 0) {
          for (const id of selectedIds) {
            const graph = context.state.getGraph();
            const descendants = graph.getDescendants(id);
            for (const desc of descendants) {
              context.state.clearLock(desc.id);
            }
            context.state.clearLock(id);
            context.state.removeNode(id);
          }
          context.state.clearSelection();
        }
      }

      const isMod = e.metaKey || e.ctrlKey;

      // Boolean operations (Ctrl/Cmd+Alt+U/S/I/E)
      if (isMod && e.altKey) {
        const { selectedIds } = context.state.getSelection();
        if (selectedIds.size >= 2) {
          const key = e.key.toLowerCase();
          if (key === 'u' || key === 's' || key === 'i' || key === 'e') {
            e.preventDefault();
            this.performBooleanOp(context, selectedIds, key);
          }
        }
      }

      // Flatten (Ctrl/Cmd+E)
      if (isMod && !e.altKey && e.key.toLowerCase() === 'e') {
        const { selectedIds } = context.state.getSelection();
        if (selectedIds.size === 1) {
          e.preventDefault();
          this.flattenNode(context, [...selectedIds][0]!);
        }
      }
    });
  }

  private nodeToSubPaths(node: BaseNode): SubPath[] {
    if (hasComponent(node, 'path')) {
      return node.components.path.subPaths;
    }
    const t = node.components.transform;
    const rect = { x: 0, y: 0, width: t.width, height: t.height };
    if (node.type === 'rect' || node.type === 'frame') {
      return [rectToSubPath(rect)];
    }
    if (node.type === 'ellipse') {
      return [ellipseToSubPath(rect)];
    }
    if (hasComponent(node, 'points')) {
      return [lineToSubPath(node.components.points.points)];
    }
    return [];
  }

  private performBooleanOp(
    context: EngineContext,
    selectedIds: Set<string>,
    op: 'u' | 's' | 'i' | 'e',
  ): void {
    const { nodes } = context.state.getScene();
    const ids = [...selectedIds];
    const allSubPaths: SubPath[] = [];

    for (const id of ids) {
      const node = nodes.get(id);
      if (!node) continue;
      allSubPaths.push(...this.nodeToSubPaths(node));
    }

    if (allSubPaths.length < 2) return;

    let resultSubPaths: SubPath[];
    switch (op) {
      case 'u':
        resultSubPaths = booleanUnion(allSubPaths);
        break;
      case 's':
        resultSubPaths = booleanSubtract(allSubPaths[0]!, allSubPaths[1]!);
        break;
      case 'i':
        resultSubPaths = booleanIntersect(allSubPaths);
        break;
      case 'e':
        resultSubPaths = booleanExclude(allSubPaths);
        break;
    }

    if (resultSubPaths.length === 0) return;

    // Calculate bounds of result
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const sp of resultSubPaths) {
      for (const v of sp.vertices) {
        minX = Math.min(minX, v.x);
        minY = Math.min(minY, v.y);
        maxX = Math.max(maxX, v.x);
        maxY = Math.max(maxY, v.y);
      }
    }
    // Normalize vertices
    for (const sp of resultSubPaths) {
      for (const v of sp.vertices) {
        v.x -= minX;
        v.y -= minY;
      }
    }

    const newNode = createNode('path', { x: minX, y: minY, width: maxX - minX, height: maxY - minY });
    context.state.addNode(newNode);
    context.state.updateComponent(newNode.id, 'path', {
      subPaths: resultSubPaths,
      fillRule: 'evenodd',
    });

    // Remove original nodes
    for (const id of ids) {
      context.state.removeNode(id);
    }

    context.state.select([newNode.id]);
  }

  private flattenNode(context: EngineContext, nodeId: string): void {
    const node = context.state.getScene().nodes.get(nodeId);
    if (!node) return;
    if (hasComponent(node, 'path')) return; // Already a path

    const subPaths = this.nodeToSubPaths(node);
    if (subPaths.length === 0) return;

    const t = node.components.transform;
    const newNode = createNode('path', { x: t.x, y: t.y, width: t.width, height: t.height });
    context.state.addNode(newNode);
    context.state.updateComponent(newNode.id, 'path', {
      subPaths,
      fillRule: 'nonzero',
    });

    context.state.removeNode(nodeId);
    context.state.select([newNode.id]);
  }

  destroy(): void {
    this.unsubscribe?.();
  }
}
