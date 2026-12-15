import { useCallback, useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useVirtualizer } from '@tanstack/react-virtual';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { useSceneWithStructure } from '@/features/editor/core/hooks';
import {
  useCanvasPorts,
  useCanvasSceneStore,
  useCanvasPageStore,
} from '@/features/editor/core/hooks/useCanvasState';
import { getSceneGraphAttachmentToken } from '@/features/editor/core/stores/scene';
import type { SceneGraph } from '@repo/engine/scene';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useLayersContext } from '../context/LayersContext';
import { LayersRowOrderContext } from '../context/LayersRowOrderContext';
import { useLayerDrag } from '../hooks/useLayerDrag';
import { useStagedLayers } from '../hooks/useStagedLayers';
import { useRevealSelection } from '../hooks/useRevealSelection';
import { useLayerTreeProjector } from '../hooks/useLayerTreeProjector';
import { LayersDragRow } from './DragRow';
import { LayersRow } from './Row';
import { rowsLockedByAncestor } from '../lockedByAncestor';
import { SelectionReveal } from './SelectionReveal';
import { LAYER_ROW_SLOT_PX } from '../layerRowMetrics';

/**
 * Rows kept mounted beyond the visible window, above and below.
 *
 * Generous on purpose. A WebKit fling does not report its scroll position
 * continuously, so a window sized to the viewport alone shows blank space until
 * the gesture settles, and `apps/native` ships this same tree to iOS.
 */
const LAYER_ROW_OVERSCAN = 16;

/** Flat-list layer tree with drag-and-drop reordering. */
interface LayersTreeProps {
  label?: string;
  contentRef?: Ref<HTMLDivElement>;
}

export function LayersTree({
  label = 'Layer tree',
  contentRef,
}: LayersTreeProps) {
  const graph = useCanvasSceneStore((state) => state.graph);
  return graph ? (
    <LayersTreeContent label={label} contentRef={contentRef} graph={graph} />
  ) : (
    <EmptyLayers contentRef={contentRef} />
  );
}

function EmptyLayers({ contentRef }: Pick<LayersTreeProps, 'contentRef'>) {
  return (
    <div ref={contentRef} className='px-5 py-2'>
      <span className='text-section-label text-foreground-muted'>
        No layers
      </span>
    </div>
  );
}

function LayersTreeContent({
  label,
  contentRef,
  graph,
}: LayersTreeProps & { graph: SceneGraph }) {
  const {
    state: { collapsedKeys },
    actions: { setCollapsedKeys },
  } = useLayersContext();
  const selectionReveal = useRevealSelection();
  const doc = useWorkspaceDoc();
  const { getRootIds } = useSceneWithStructure();
  const ports = useCanvasPorts();
  const activePageId = useCanvasPageStore((s) => s.activePageId);

  const rootIds = getRootIds();
  const pageId = activePageId ?? findScenePage(doc, graph)?.id ?? '';
  const { projector, revision } = useLayerTreeProjector(doc, graph, pageId);

  const scrollRef = useRef<HTMLDivElement>(null);
  const getRowRoot = useCallback(() => scrollRef.current, []);
  const { intent, handleDragEnd, getDragGroup, handleDragStart } = useLayerDrag(
    setCollapsedKeys,
    getRowRoot,
  );

  const staged = useStagedLayers();
  const { flatItems, lockedByAncestor } = useMemo(
    () => {
      const items = projector.project(rootIds, collapsedKeys);
      const held = rowsLockedByAncestor(items);
      // A landing's new rows appear with it on the canvas; its containers
      // arrive collapsed, so their own rows are the only ones to leave out.
      return {
        flatItems: items.some((item) => staged.isStaged(item.node.id))
          ? items.filter((item) => !staged.isStaged(item.node.id))
          : items,
        lockedByAncestor: held,
      };
    },
    // `revision` names the projector's invalidations; rootIds is reference-stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projector, revision, rootIds, collapsedKeys, staged.version],
  );

  // Rows read the visible order only on a Shift-click: a ref keeps the getter
  // stable, so no memoized row re-renders when the list changes.
  const flatItemsRef = useRef(flatItems);
  useLayoutEffect(() => {
    flatItemsRef.current = flatItems;
  }, [flatItems]);
  const getRowOrder = useCallback(() => flatItemsRef.current, []);

  // The tree owns its own scrolling so the virtualizer has a viewport it can
  // measure without the panel above having to hand one down.
  // Fixed-height slots keep their measurements by index. React rows below
  // keep their layer key when a row moves to a different slot.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual keeps mutable state the compiler cannot memoize.
  const virtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => LAYER_ROW_SLOT_PX,
    overscan: LAYER_ROW_OVERSCAN,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const revealIndex =
    selectionReveal?.pending &&
    selectionReveal.attachment === getSceneGraphAttachmentToken(ports.scene)
      ? flatItems.findIndex((item) => item.key === selectionReveal.key)
      : -1;

  // A virtualized tree holds only its window, so a row can no longer be
  // counted by looking at its siblings: each says where it sits in the whole
  // tree and how big the tree is, or a screen reader announces "3 of 40" in a
  // document with ten thousand layers. One added layer shifts every row
  // below it, so the tree writes these two attributes itself rather than
  // re-rendering each memoized row for two numbers.
  const windowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slots = windowRef.current?.children;
    if (!slots) return;
    const setSize = String(flatItems.length);
    virtualRows.forEach((virtualRow, slot) => {
      const row = slots[slot]?.querySelector('[role="treeitem"]');
      if (!row) return;
      const posInSet = String(virtualRow.index + 1);
      if (row.getAttribute('aria-posinset') !== posInSet)
        row.setAttribute('aria-posinset', posInSet);
      if (row.getAttribute('aria-setsize') !== setSize)
        row.setAttribute('aria-setsize', setSize);
    });
  });

  if (rootIds.length === 0) return <EmptyLayers contentRef={contentRef} />;

  return (
    <LayersRowOrderContext value={getRowOrder}>
      <DragProvider
        getDragGroup={getDragGroup}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div
          ref={scrollRef}
          role='tree'
          aria-label={label}
          {...REPLAY_PRIVATE}
          aria-multiselectable='true'
          // `min-h-0 flex-1` rather than `h-full`: a percentage height only
          // resolves against a parent whose own height is definite, and engines
          // disagree about when a flex item's height counts as definite. Getting
          // that wrong leaves the scroller shorter than the space it was given:
          // the list looks correct and simply stops, with the panel's background
          // below it. Filling as a flex item asks no such question.
          className='min-h-0 flex-1 overflow-y-auto overflow-x-hidden scrollbar-themed'
        >
          {selectionReveal && revealIndex >= 0 && (
            <SelectionReveal
              key={selectionReveal.version}
              index={revealIndex}
              request={selectionReveal}
              scrollToIndex={(index) =>
                virtualizer.scrollToIndex(index, { align: 'auto' })
              }
            />
          )}
          {/*
          The spacer carries the full scroll height; the block inside holds only
          the rows in the window and is translated to where they belong.

          Rows are exactly the panel's width: a long name fades at the edge
          and the row's trailing controls stay in view, so the tree never
          scrolls sideways.
        */}
          <div
            ref={contentRef}
            style={{ height: virtualizer.getTotalSize() }}
            className='px-1 pb-2 w-full'
          >
            <div
              ref={windowRef}
              className='flex flex-col'
              style={{
                transform: `translateY(${virtualRows[0]?.start ?? 0}px)`,
              }}
            >
              {virtualRows.map((virtualRow) => {
                const index = virtualRow.index;
                const item = flatItems[index]!;
                const { target, key, node, depth, hasChildren, draggable } =
                  item;
                const nodeId = target.kind === 'node' ? target.nodeId : null;

                const isIntoFrame =
                  nodeId !== null &&
                  intent?.type === 'into' &&
                  intent.frameId === nodeId;
                const insertLineBefore =
                  nodeId !== null &&
                  intent?.type === 'before' &&
                  intent.targetId === nodeId;
                const insertLineAfter =
                  nodeId !== null &&
                  intent?.type === 'after' &&
                  intent.targetId === nodeId;

                const previous = flatItems[index - 1];
                const prevId =
                  previous?.target.kind === 'node'
                    ? previous.target.nodeId
                    : undefined;
                const isFirstChildOfTargetFrame =
                  nodeId !== null &&
                  intent?.type === 'into' &&
                  node.parentId === intent.frameId &&
                  prevId === intent.frameId;

                return (
                  // The slot, not the row, is what the virtualizer measured. The
                  // row keeps its own `h-7`; the 2px the list used to spend on
                  // `gap-0.5` lives here, so the drop zone the drag controller
                  // reads off `[data-layer-id]` is still the row itself.
                  <div key={key} style={{ height: LAYER_ROW_SLOT_PX }}>
                    {draggable && nodeId !== null ? (
                      <LayersDragRow
                        nodeId={nodeId}
                        node={node}
                        depth={depth}
                        hasChildren={hasChildren}
                        isDropTarget={isIntoFrame}
                        lockedByAncestor={lockedByAncestor.has(key)}
                        insertLineBefore={
                          insertLineBefore || isFirstChildOfTargetFrame
                        }
                        insertLineAfter={insertLineAfter}
                      />
                    ) : (
                      <LayersRow
                        target={target}
                        node={node}
                        depth={depth}
                        hasChildren={hasChildren}
                        lockedByAncestor={lockedByAncestor.has(key)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </DragProvider>
    </LayersRowOrderContext>
  );
}
