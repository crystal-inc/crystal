import { useState } from 'react';
import { getNodeWorldCornerBounds, type Bounds } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import { useWindowEvent } from '@repo/shared/react';
import { useHoveredId, type CanvasSurface } from '@/features/editor/core/hooks';
import { useWorkspaceEditable } from '@/features/editor/core/hooks/useWorkspaceEditable';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { canEditPrototypeOnCanvas } from '@/features/editor/core/operations/prototype/commitPrototype';
import { connectHandlePoint } from '@/features/editor/core/prototype/connectionRoute';
import { HANDLE_RADIUS } from '../ConnectHandle';
import { projectBox } from '../prototypeSurfaceGeometry';

/** How close to a kept hover handle the pointer may stray, in px. */
const HANDLE_SLACK = 6;

/**
 * The layers that show a connect handle: the single selected layer, the layer
 * under the pointer, and the one a connection is being dragged from. The
 * canvas forgets its hover the moment the pointer moves onto the handle (it
 * sits above the canvas), so the hovered layer's handle is KEPT while the
 * pointer stays on that layer or its handle, and let go once it strays. Someone
 * who may only view the file gets none.
 */
export function useConnectSources(
  graph: SceneGraph,
  canvas: CanvasSurface,
  selectedIds: ReadonlySet<string>,
) {
  const editable = useWorkspaceEditable(useWorkspaceDoc());
  const hoveredId = useHoveredId();
  const [kept, setKept] = useState<string | null>(null);
  const [onHandle, setOnHandle] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const connectable = (id: string | null): id is string => {
    const node = id === null ? undefined : graph.getNode(id);
    return (
      editable && node !== undefined && canEditPrototypeOnCanvas(graph, node)
    );
  };
  const candidate = connectable(hoveredId) ? hoveredId : null;
  if (candidate !== null && candidate !== kept) setKept(candidate);

  useWindowEvent(
    'pointermove',
    (event) => {
      if (kept === null || hoveredId === kept || onHandle === kept) return;
      const world = getNodeWorldCornerBounds(graph, kept);
      const box = world ? projectBox(canvas, world) : null;
      const at = canvas.toSurface(
        canvas.clientToWorld(event.clientX, event.clientY),
      );
      if (box && near(box, at)) return;
      setKept(candidate);
    },
    kept !== null,
  );

  const selected = selectedIds.size === 1 ? [...selectedIds][0]! : null;
  const ids = [
    ...new Set(
      [selected, kept, dragging].filter((id): id is string => connectable(id)),
    ),
  ];
  return { ids, setOnHandle, setDragging };
}

/** Inside the layer's box, or close enough to its handle. */
function near(box: Bounds, at: { x: number; y: number }): boolean {
  const handle = connectHandlePoint(box);
  if (
    Math.hypot(at.x - handle.x, at.y - handle.y) <=
    HANDLE_RADIUS + HANDLE_SLACK
  )
    return true;
  return (
    at.x >= box.x &&
    at.x <= box.x + box.width &&
    at.y >= box.y &&
    at.y <= box.y + box.height
  );
}
