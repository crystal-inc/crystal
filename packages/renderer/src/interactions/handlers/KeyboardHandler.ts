/**
 * Handles global keyboard shortcuts while the canvas is active.
 *
 * - Delete / Backspace — removes all selected nodes
 * - Ctrl/Cmd+Alt+U/S/I/E — boolean operations (union, subtract, intersect, exclude)
 * - Ctrl/Cmd+E — flatten shape to path
 */
import { createNode, hasComponent } from '@repo/engine/nodes';
import {
  booleanUnion, booleanSubtract, booleanIntersect, booleanExclude,
  nodeToSubPaths, computeSubPathsBounds, normalizeSubPaths,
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

      const editingState = context.state.getEditingState();

      // While editing, suppress all global keyboard shortcuts
      if (editingState.nodeId) return;

      // Enter key on selected text node: enter editing
      if (e.key === 'Enter') {
        const { selectedIds } = context.state.getSelection();
        if (selectedIds.size === 1) {
          const nodeId = selectedIds.values().next().value as string;
          const node = context.state.getGraph().getNode(nodeId);
          if (node?.type === 'text' && context.textEditing) {
            context.textEditing.enterEditing(nodeId);
            return;
          }
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        this.handleDelete(context);
      }

      const isMod = e.metaKey || e.ctrlKey;

      if (isMod && e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'u' || key === 's' || key === 'i' || key === 'e') {
          e.preventDefault();
          this.handleBooleanOp(context, key);
        }
        if (key === 'k') {
          e.preventDefault();
          context.state.createComponentFromSelection();
        }
      }

      if (isMod && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        this.handleFlatten(context);
      }
    });
  }

  private handleDelete(context: EngineContext): void {
    const { selectedIds } = context.state.getSelection();
    if (selectedIds.size === 0) return;
    for (const id of selectedIds) {
      const graph = context.state.getGraph();
      for (const desc of graph.getDescendants(id)) {
        context.state.clearLock(desc.id);
      }
      context.state.clearLock(id);
      context.state.removeNode(id);
    }
    context.state.clearSelection();
  }

  private handleBooleanOp(context: EngineContext, op: 'u' | 's' | 'i' | 'e'): void {
    const { selectedIds } = context.state.getSelection();
    if (selectedIds.size < 2) return;

    const { nodes } = context.state.getScene();
    const allSubPaths: SubPath[] = [];
    const ids = [...selectedIds];

    for (const id of ids) {
      const node = nodes.get(id);
      if (node) allSubPaths.push(...nodeToSubPaths(node));
    }
    if (allSubPaths.length < 2) return;

    let result: SubPath[];
    switch (op) {
      case 'u': result = booleanUnion(allSubPaths); break;
      case 's': result = booleanSubtract(allSubPaths[0]!, allSubPaths[1]!); break;
      case 'i': result = booleanIntersect(allSubPaths); break;
      case 'e': result = booleanExclude(allSubPaths); break;
    }
    if (result.length === 0) return;

    const bounds = computeSubPathsBounds(result);
    normalizeSubPaths(result, bounds);

    const newNode = createNode('path', {
      x: bounds.minX, y: bounds.minY,
      width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY,
    });
    context.state.addNode(newNode);
    context.state.updateComponent(newNode.id, 'path', { subPaths: result, fillRule: 'evenodd' });
    for (const id of ids) context.state.removeNode(id);
    context.state.select([newNode.id]);
  }

  private handleFlatten(context: EngineContext): void {
    const { selectedIds } = context.state.getSelection();
    if (selectedIds.size !== 1) return;

    const nodeId = [...selectedIds][0]!;
    const node = context.state.getScene().nodes.get(nodeId);
    if (!node || hasComponent(node, 'path')) return;

    const subPaths = nodeToSubPaths(node);
    if (subPaths.length === 0) return;

    const t = node.components.transform;
    const newNode = createNode('path', { x: t.x, y: t.y, width: t.width, height: t.height });
    context.state.addNode(newNode);
    context.state.updateComponent(newNode.id, 'path', { subPaths, fillRule: 'nonzero' });
    context.state.removeNode(nodeId);
    context.state.select([newNode.id]);
  }

  destroy(): void {
    this.unsubscribe?.();
  }
}
