import { useMemo } from 'react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { useSceneWithStructure } from '@/features/editor/core/hooks';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useLayersContext } from '../context/LayersContext';
import { useLayerDrag } from '../hooks/useLayerDrag';
import { useRevealSelection } from '../hooks/useRevealSelection';
import { LayersDragRow } from './DragRow';
import { LayersRow } from './Row';
import { buildLayerTreeProjection } from '../layerTreeProjection';

/** Flat-list layer tree with drag-and-drop reordering. */
export function LayersTree() {
  const {
    state: { collapsedKeys },
    actions: { setCollapsedKeys },
  } = useLayersContext();
  useRevealSelection();
  const doc = useWorkspaceDoc();
  const { getRootIds, structuralVersion } = useSceneWithStructure();
  const version = useSceneStore((s) => s.version);
  const activePageId = useActivePageStore((s) => s.activePageId);

  const rootIds = getRootIds();
  const graph = requireGraph();
  const pageId = activePageId ?? findScenePage(doc, graph)?.id ?? '';

  const { intent, handleDragEnd, getDragGroup, handleDragStart } =
    useLayerDrag(setCollapsedKeys);

  const flatItems = useMemo(
    () =>
      buildLayerTreeProjection({
        pageId,
        graph,
        components: doc.componentIndex,
        rootIds,
        collapsedKeys,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structuralVersion, version, collapsedKeys, doc, graph, pageId],
  );

  if (rootIds.length === 0) {
    return (
      <div className='px-5 py-2'>
        <span className='text-section-label text-foreground-muted'>
          No layers
        </span>
      </div>
    );
  }

  return (
    <DragProvider
      getDragGroup={getDragGroup}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div
        role='tree'
        aria-label='Layer tree'
        aria-multiselectable='true'
        className='overflow-x-auto scrollbar-themed'
      >
        <div className='flex flex-col gap-0.5 px-1 w-max min-w-full'>
          {flatItems.map((item, index) => {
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

            return draggable && nodeId !== null ? (
              <LayersDragRow
                key={key}
                nodeId={nodeId}
                node={node}
                depth={depth}
                hasChildren={hasChildren}
                isDropTarget={isIntoFrame}
                insertLineBefore={insertLineBefore || isFirstChildOfTargetFrame}
                insertLineAfter={insertLineAfter}
              />
            ) : (
              <LayersRow
                key={key}
                target={target}
                node={node}
                depth={depth}
                hasChildren={hasChildren}
              />
            );
          })}
        </div>
      </div>
    </DragProvider>
  );
}
