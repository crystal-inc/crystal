import { useCallback, useMemo, useRef, type Ref } from 'react';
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
import { useLayerDrag } from '../hooks/useLayerDrag';
import { useStagedLayers } from '../hooks/useStagedLayers';
import { useRevealSelection } from '../hooks/useRevealSelection';
import { useLayerTreeProjector } from '../hooks/useLayerTreeProjector';
import { LayersDragRow } from './DragRow';
import { LayersRow } from './Row';
import { SelectionReveal } from './SelectionReveal';
import {
  buildMatchingLayerTreeProjection,
  type LayerTreeBranchFilter,
} from '../layerTreeProjection';
import { LAYER_ROW_SLOT_PX } from '../layerRowMetrics';

/**
 * Rows kept mounted beyond the visible window, above and below.
 *
 * Generous on purpose. A WebKit fling does not report its scroll position
 * continuously, so a window sized to the viewport alone shows blank space until
 * the gesture settles — and `apps/native` ships this same tree to iOS.
 */
const LAYER_ROW_OVERSCAN = 16;

/** Flat-list layer tree with drag-and-drop reordering. */
interface LayersTreeProps {
  label?: string;
  contentRef?: Ref<HTMLDivElement>;
  matchingNodeIds?: ReadonlySet<string>;
  branchFilter?: LayerTreeBranchFilter;
}

export function LayersTree({
  label = 'Layer tree',
  contentRef,
  matchingNodeIds,
  branchFilter,
}: LayersTreeProps) {
  const graph = useCanvasSceneStore((state) => state.graph);
  return graph ? (
    <LayersTreeContent
      label={label}
      contentRef={contentRef}
      graph={graph}
      matchingNodeIds={matchingNodeIds}
      branchFilter={branchFilter}
    />
  ) : (
    <EmptyLayers contentRef={contentRef} />
  );
}

function EmptyLayers({
  contentRef,
  filtered,
}: Pick<LayersTreeProps, 'contentRef'> & { filtered?: boolean }) {
  return (
    <div ref={contentRef} className='px-5 py-2'>
      <span
        role={filtered ? 'status' : undefined}
        className='text-section-label text-foreground-muted'
      >
        {filtered ? 'No layers match this status' : 'No layers'}
      </span>
    </div>
  );
}

function LayersTreeContent({
  label,
  contentRef,
  graph,
  matchingNodeIds,
  branchFilter,
}: LayersTreeProps & { graph: SceneGraph }) {
  const {
    state: { collapsedKeys },
    actions: { setCollapsedKeys },
  } = useLayersContext();
  const selectionReveal = useRevealSelection(matchingNodeIds === undefined);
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
  const flatItems = useMemo(
    () => {
      const items = matchingNodeIds
        ? buildMatchingLayerTreeProjection({
            pageId,
            graph,
            components: doc.componentIndex,
            rootIds,
            matches: matchingNodeIds,
          })
        : projector.project(rootIds, collapsedKeys, branchFilter);
      // A landing's new rows appear with it on the canvas; its containers
      // arrive collapsed, so their own rows are the only ones to leave out.
      return items.some((item) => staged.isStaged(item.node.id))
        ? items.filter((item) => !staged.isStaged(item.node.id))
        : items;
    },
    // `revision` names the projector's invalidations (graph batches and
    // component changes, which the matching projection follows too);
    // rootIds is reference-stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      projector,
      revision,
      rootIds,
      collapsedKeys,
      staged.version,
      matchingNodeIds,
      branchFilter,
    ],
  );

  // The tree owns its own scrolling so the virtualizer has a viewport it can
  // measure without the panel above having to hand one down.
  const virtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => LAYER_ROW_SLOT_PX,
    overscan: LAYER_ROW_OVERSCAN,
    getItemKey: (index) => flatItems[index]!.key,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const revealIndex =
    selectionReveal?.pending &&
    selectionReveal.attachment === getSceneGraphAttachmentToken(ports.scene)
      ? flatItems.findIndex((item) => item.key === selectionReveal.key)
      : -1;

  if (flatItems.length === 0)
    return (
      <EmptyLayers
        contentRef={contentRef}
        filtered={matchingNodeIds !== undefined}
      />
    );

  return (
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
        // that wrong leaves the scroller shorter than the space it was given —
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
            className='flex flex-col'
            style={{ transform: `translateY(${virtualRows[0]?.start ?? 0}px)` }}
          >
            {virtualRows.map((virtualRow) => {
              const index = virtualRow.index;
              const item = flatItems[index]!;
              const { target, key, node, depth, hasChildren, draggable } = item;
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

              // A virtualized tree holds only its window, so the row can no
              // longer be counted by looking at its siblings. It has to say
              // where it sits and how many there are.
              const position = {
                posInSet: index + 1,
                setSize: flatItems.length,
              };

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
                      insertLineBefore={
                        insertLineBefore || isFirstChildOfTargetFrame
                      }
                      insertLineAfter={insertLineAfter}
                      {...position}
                    />
                  ) : (
                    <LayersRow
                      target={target}
                      node={node}
                      depth={depth}
                      hasChildren={hasChildren}
                      {...position}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </DragProvider>
  );
}
