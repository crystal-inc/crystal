import { useState, useMemo, useCallback, useRef } from 'react';
import { DragDropProvider, PointerSensor } from '@dnd-kit/react';
import { isSortable } from '@dnd-kit/react/sortable';
import { useSceneStore } from '@/store/scene';
import { useEscapeLockStore, trySetEscapeLock } from '@/features/editor/locks';
import { getWorldTransform } from '@/utils/worldTransform';
import { getParentWorldOffset } from '@/utils/bounds';
import type { SceneNode } from '@/types/nodes';
import SortableLayerRow from './SortableLayerRow';
import { RestrictToElement } from '@dnd-kit/dom/modifiers';

// dnd-kit blocks drag when pointer is over an interactive element (button, a, input…).
// LayerRow is a <button>, so we override this behaviour.
const sensors = [PointerSensor.configure({ preventActivation: () => false })];

// --- flat list ---

type FlatItem = { id: string; depth: number };

function buildFlatItems(
  rootIds: string[],
  nodes: Map<string, SceneNode>,
  collapsed: Set<string>,
  excludedIds: Set<string>,
): FlatItem[] {
  const items: FlatItem[] = [];

  const dfs = (ids: string[], depth: number) => {
    for (const id of [...ids].reverse()) {
      if (excludedIds.has(id)) continue;
      items.push({ id, depth });
      const node = nodes.get(id);
      if (node && !collapsed.has(id) && node.childrenIds.length > 0) {
        dfs(node.childrenIds, depth + 1);
      }
    }
  };

  dfs(rootIds, 0);
  return items;
}

// --- LayerTree ---

export default function LayerTree() {
  const rootIds = useSceneStore((s) => s.rootIds);
  const nodes = useSceneStore((s) => s.nodes);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [draggingId, setDraggingId] = useState<string | null>(null);

  // The flat order dnd-kit sees during drag — descendants of the dragged node
  // are excluded, so the parent drags as one unit. Used in onDragEnd to
  // resolve which node was displaced (source.index → targetId).
  const dragFlatOrder = useRef<string[]>([]);

  const flatItems = useMemo(() => {
    const excludedIds = draggingId
      ? new Set(useSceneStore.getState().getDescendants(draggingId).map((d) => d.id))
      : new Set<string>();
    return buildFlatItems(rootIds, nodes, collapsed, excludedIds);
  }, [rootIds, nodes, collapsed, draggingId]);

  const toggleCollapse = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const handleDragStart = useCallback(
    (_event: unknown) => {
      const event = _event as { operation: { source: { id: unknown } } };
      const sourceId = String(event.operation.source.id);

      // Pre-compute the flat order without source's descendants.
      // This matches what dnd-kit will see after setDraggingId triggers a re-render.
      // Must be done before setDraggingId so we still have the full flatItems here.
      const excludedIds = new Set(
        useSceneStore.getState().getDescendants(sourceId).map((d) => d.id),
      );
      dragFlatOrder.current = flatItems
        .filter((item) => !excludedIds.has(item.id))
        .map((item) => item.id);

      setDraggingId(sourceId);
    },
    [flatItems],
  );

  const handleDragEnd = useCallback((_event: unknown) => {
    setDraggingId(null);

    const event = _event as { operation: { source: unknown; canceled: boolean } };
    const { source } = event.operation;

    if (!isSortable(source)) return;
    if (event.operation.canceled) return;

    const sourceId = String(source.id);
    const finalIndex = source.index;
    const initialIndex = source.initialIndex;

    if (finalIndex === initialIndex) return;

    // source.index is a position in dragFlatOrder (descendants excluded).
    // The node at that position is the one the source displaced.
    const targetId = dragFlatOrder.current[finalIndex];
    if (!targetId) return;

    const state = useSceneStore.getState();
    const sourceNode = state.nodes.get(sourceId);
    const targetNode = state.nodes.get(targetId);
    if (!sourceNode || !targetNode) return;

    // Prevent dropping a frame onto its own descendant (e.g. frame → child)
    const descendants = new Set(state.getDescendants(sourceId).map((d) => d.id));
    if (descendants.has(targetId)) return;

    // targetNode.parentId determines the new parent (null = root level).
    // This is how a child escapes a frame: if target is a root node, newParentId = null.
    const newParentId = targetNode.parentId;
    const siblings = newParentId
      ? (state.nodes.get(newParentId)?.childrenIds ?? [])
      : state.rootIds;

    const targetStoreIndex = siblings.indexOf(targetId);
    if (targetStoreIndex === -1) return;

    // Store arrays are reversed relative to display order,
    // so drag direction determines which side of the target we insert on.
    const draggingDown = finalIndex > initialIndex;
    let insertStoreIndex = draggingDown ? targetStoreIndex : targetStoreIndex + 1;

    // Same-parent reorder: compensate for the source being removed before insertion.
    if (sourceNode.parentId === newParentId) {
      const sourceStoreIndex = siblings.indexOf(sourceId);
      if (sourceStoreIndex < insertStoreIndex) insertStoreIndex--;
      if (insertStoreIndex === sourceStoreIndex) return;
    }

    const lockStore = useEscapeLockStore.getState();

    // Escape lock: if the user tries to drag the node back into the frame it just escaped from
    // via the layers panel, silently ignore the drop. The lock exists so that the canvas drag
    // system can't immediately re-absorb the node back into the frame it was removed from.
    // The lock is cleared once the node is moved far enough away on the canvas (see InteractionHandler.onPointerUp).
    if (newParentId && lockStore.isBlocked(sourceId, newParentId)) return;

    // Capture world-space position before reparenting so we can restore it afterwards.
    // Reparenting changes the local coordinate origin; without this correction the node
    // would jump on the canvas even though its logical position in the tree changed.
    const worldPos = getWorldTransform(state.nodes, sourceId);

    state.moveNode(sourceId, newParentId, insertStoreIndex);

    // Re-express the same world position in the new parent's local coordinate space.
    const newParentOffset = getParentWorldOffset(state.nodes, newParentId);
    state.updateNode(sourceId, {
      x: worldPos.x - newParentOffset.x,
      y: worldPos.y - newParentOffset.y,
    });

    // If the node just left a frame, try to lock it out of that frame so canvas drag can't
    // pull it back in while the user hasn't explicitly moved it away yet.
    // trySetEscapeLock only locks if the node still geometrically overlaps the frame —
    // if it's already outside, no lock is needed. The lock is specific to this one frame.
    const oldParentId = sourceNode.parentId;
    if (oldParentId && state.nodes.get(oldParentId)?.type === 'frame' && newParentId !== oldParentId) {
      trySetEscapeLock(sourceId, oldParentId);
    }
  }, []);

  if (rootIds.length === 0) {
    return (
      <div className="px-4 py-2">
        <span className="text-[11px] text-foreground-muted">No layers</span>
      </div>
    );
  }

  return (
    <DragDropProvider
      sensors={sensors}
      modifiers={[
        RestrictToElement.configure({
          element: (op) =>
            (op.source as unknown as { element?: Element | null } | null)?.element?.parentElement ??
            null,
        }),
      ]}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="flex flex-col gap-px">
        {flatItems.map(({ id, depth }, index) => {
          const node = nodes.get(id);
          if (!node) return null;
          return (
            <SortableLayerRow
              key={id}
              node={node}
              index={index}
              depth={depth}
              isCollapsed={collapsed.has(id)}
              onToggleCollapse={toggleCollapse}
            />
          );
        })}
      </div>
    </DragDropProvider>
  );
}
