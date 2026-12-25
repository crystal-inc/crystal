import { screenToWorld } from '@repo/engine/geometry';
import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  mainCanvasViewState,
  type CanvasViewStatePorts,
} from '@/features/editor/core/engine/canvasStateBinding';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { mainCanvasAcceptsCommands } from '../../workspace/currentMainCanvasSession';
import { createInstance } from './createInstance';

/** Where a new instance goes: the middle of the visible canvas, or under a pointer. */
export type InstancePlacement =
  | { readonly kind: 'center'; readonly variantId?: string }
  | {
      readonly kind: 'pointer';
      readonly clientX: number;
      readonly clientY: number;
    };

/**
 * Place an instance of a component set, centred on the placement point, on
 * the canvas's current page: from the preview, context menu or a drop.
 *
 * Returns null when the canvas takes no commands (a prototype plays on it), or
 * when a pointer placement is not over the visible canvas (the drop missed it),
 * so the caller can treat it as a cancelled drag.
 */
export async function placeComponentInstance(
  componentSetId: string,
  placement: InstancePlacement,
  ports: CanvasViewStatePorts = mainCanvasViewState,
): Promise<OperationResult<{ instanceId: NodeId }> | null> {
  if (!mainCanvasAcceptsCommands()) return null;
  const size = ports.viewportSize.getState();
  const visible = getCanvasVisibleRect(ports.viewportSize);
  if (visible.width === 0 || visible.height === 0) return null;
  const screen =
    placement.kind === 'center'
      ? { x: visible.x + visible.width / 2, y: visible.y + visible.height / 2 }
      : {
          x: placement.clientX - size.originX,
          y: placement.clientY - size.originY,
        };
  if (
    screen.x < visible.x ||
    screen.y < visible.y ||
    screen.x > visible.x + visible.width ||
    screen.y > visible.y + visible.height
  )
    return null;
  const world = screenToWorld(screen.x, screen.y, ports.viewport.getState());
  const variantId =
    placement.kind === 'center' ? placement.variantId : undefined;
  const { width, height } = variantSize(componentSetId, ports, variantId);
  return createInstance({
    componentSetId: componentSetId as NodeId,
    variantId: variantId as NodeId | undefined,
    position: { x: world.x - width / 2, y: world.y - height / 2 },
  });
}

function variantSize(
  componentSetId: string,
  ports: CanvasViewStatePorts,
  variantId?: string,
): { width: number; height: number } {
  const doc = getCurrentDoc();
  const pageId = ports.page.getState().activePageId;
  const resolved =
    doc && pageId
      ? doc.componentRegistry.resolveComponentSet({
          pageId,
          nodeId: componentSetId,
        })
      : undefined;
  const set = resolved?.node.components.componentSet;
  const variant = set
    ? resolved.scene.getNode(variantId ?? set.defaultVariantId)
    : undefined;
  return variant
    ? {
        width: variant.components.transform.width,
        height: variant.components.transform.height,
      }
    : { width: 0, height: 0 };
}
