import { useState, useMemo, useCallback, useEffect } from 'react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import type { DragEndEvent } from '@repo/ui-kit/list/drag';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { trySetEscapeLock, trySetEnterLock } from '@/features/editor/scene/operations/locks';
import { moveNodePreservingWorldPosition } from '@/features/editor/scene/operations/moveNode';
import type { BaseNode } from '@repo/engine/nodes';
import DraggableLayerRow from './DraggableLayerRow';
import { LayerDragController } from '../utils/LayerDragController';
import type { DropIntent } from '../utils/LayerDragController';

// --- flat list ---

type FlatItem = { id: string; depth: number };

function buildFlatItems(
  rootIds: readonly string[],
  nodes: ReadonlyMap<string, BaseNode>,
  collapsed: Set<string>,
): FlatItem[] {
  const items: FlatItem[] = [];

  const dfs = (ids: readonly string[], depth: number) => {
    for (const id of [...ids].reverse()) {
      items.push({ id, depth });
      const node = nodes.get(id);
      const childrenIds = node?.components.children?.childrenIds ?? [];
      if (node && !collapsed.has(id) && childrenIds.length > 0) {
        dfs(childrenIds, depth + 1);
      }
    }
  };

  dfs(rootIds, 0);
  return items;
}

// --- applyIntent ---

function applyIntent(
  sourceId: string,
  intent: NonNullable<DropIntent>,
  setCollapsed: (fn: (prev: Set<string>) => Set<string>) => void,
): void {
  const state = useSceneStore.getState();
  const graph = state.graph;
  const oldParentId = graph.getNode(sourceId)?.parentId ?? null;

  switch (intent.type) {
    case 'into': {
      const frame = graph.getNode(intent.frameId);
      if (!frame) return;
      const childrenIds = frame.components.children?.childrenIds ?? [];
      moveNodePreservingWorldPosition(sourceId, intent.frameId, childrenIds.length);
      setCollapsed((prev) => {
        const n = new Set(prev);
        n.delete(intent.frameId);
        return n;
      });
      break;
    }
    case 'before':
    case 'after': {
      const parentNode = intent.newParentId ? graph.getNode(intent.newParentId) : null;
      const siblings = intent.newParentId
        ? (parentNode?.components.children?.childrenIds ?? [])
        : [...graph.getRootIds()];
      const targetIdx = siblings.indexOf(intent.targetId);
      if (targetIdx === -1) return;

      // Store arrays are reversed relative to display order:
      // 'before' in display = higher z-order = higher index in store
      // 'after'  in display = lower z-order  = lower index in store
      let insertIdx = intent.type === 'before' ? targetIdx + 1 : targetIdx;

      // Compensate for same-parent removal before insertion
      const srcIdx = siblings.indexOf(sourceId);
      if (srcIdx !== -1 && srcIdx < insertIdx) insertIdx--;
      if (insertIdx === srcIdx) return;

      moveNodePreservingWorldPosition(sourceId, intent.newParentId, insertIdx);
      break;
    }
  }

  const newParentId = intent.type === 'into' ? intent.frameId : intent.newParentId;

  // Node left a frame → escape lock prevents canvas drag re-absorbing it
  if (
    oldParentId &&
    graph.getNode(oldParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
    trySetEscapeLock(sourceId, oldParentId);
  }

  // Node entered a frame → enter lock prevents canvas drag pulling it back out
  if (
    newParentId &&
    useSceneStore.getState().graph.getNode(newParentId)?.type === 'frame' &&
    newParentId !== oldParentId
  ) {
    trySetEnterLock(sourceId, newParentId);
  }
}

// --- LayerTree ---

export default function LayerTree() {
  // SceneGraph mutates internal structures in place, so selectors like
  // `getRootIds()` return the same reference after every change. Subscribing
  // to `version` (a monotonic counter bumped on every mutation) forces a
  // re-render whenever the graph changes, regardless of reference identity.
  const version = useSceneStore((s) => s.version);
  const graph = useSceneStore((s) => s.graph);
  const rootIds = graph.getRootIds();
  const allNodes = graph.getAllNodes();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [intent, setIntent] = useState<DropIntent>(null);

  const flatItems = useMemo(
    () => buildFlatItems(rootIds, allNodes, collapsed),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, collapsed],
  );

  const toggleCollapse = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const controller = useMemo(
    () =>
      new LayerDragController({
        getNodeType: (id) => useSceneStore.getState().graph.getNode(id)?.type,
        getNodeParentId: (id) => useSceneStore.getState().graph.getNode(id)?.parentId ?? null,
        getDescendantIds: (id) =>
          useSceneStore.getState().getDescendants(id).map((d) => d.id),
        rowAttribute: 'data-layer-id',
        onIntentChange: setIntent,
      }),
    [],
  );

  useEffect(() => {
    if (!draggingId) return;
    controller.start(draggingId);
    const onMove = (e: PointerEvent) => controller.move(e.clientX, e.clientY);
    window.addEventListener('pointermove', onMove);
    return () => {
      window.removeEventListener('pointermove', onMove);
      controller.cancel();
    };
  }, [draggingId, controller]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDraggingId(null);

      if (event.canceled) {
        controller.cancel();
        return;
      }

      const committed = controller.end();
      if (committed) applyIntent(event.sourceId, committed, setCollapsed);
    },
    [controller],
  );

  if (rootIds.length === 0) {
    return (
      <div className="px-4 py-2">
        <span className="text-[11px] text-foreground-muted">No layers</span>
      </div>
    );
  }

  return (
    <DragProvider
      getDragGroup={(sourceId) => {
        const state = useSceneStore.getState();
        return state.getDescendants(sourceId).map((d) => d.id);
      }}
      onDragStart={({ sourceId }) => setDraggingId(sourceId)}
      onDragEnd={handleDragEnd}
    >
      <div className="flex flex-col gap-0.5">
        {flatItems.map(({ id, depth }, index) => {
          const node = allNodes.get(id);
          if (!node) return null;

          const isIntoFrame = intent?.type === 'into' && intent.frameId === id;
          const insertLineBefore = intent?.type === 'before' && intent.targetId === id;
          const insertLineAfter = intent?.type === 'after' && intent.targetId === id;

          // For into expanded frame: also show line before the first child
          const prevId = flatItems[index - 1]?.id;
          const isFirstChildOfTargetFrame =
            intent?.type === 'into' &&
            node.parentId === intent.frameId &&
            prevId === intent.frameId;

          return (
            <DraggableLayerRow
              key={id}
              node={node}
              depth={depth}
              isCollapsed={collapsed.has(id)}
              onToggleCollapse={toggleCollapse}
              isDropTarget={isIntoFrame}
              insertLineBefore={insertLineBefore || isFirstChildOfTargetFrame}
              insertLineAfter={insertLineAfter}
            />
          );
        })}
      </div>
    </DragProvider>
  );
}
