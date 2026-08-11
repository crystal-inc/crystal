import { useMemo } from 'react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { resolveChildrenIds, type SceneGraphLike } from '@repo/engine/scene';
import { useSceneWithStructure } from '@/features/editor/core/hooks';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useLayersContext } from '../context/LayersContext';
import { useLayerDrag } from '../hooks/useLayerDrag';
import { useRevealSelection } from '../hooks/useRevealSelection';
import { LayersDragRow } from './DragRow';

type FlatItem = { id: string; key: string; depth: number };

function buildFlatItems(
  rootIds: readonly string[],
  nodes: ReadonlyMap<string, BaseNode>,
  collapsed: Set<string>,
  graph: SceneGraphLike,
): FlatItem[] {
  const items: FlatItem[] = [];
  // keyPrefix propagates through the subtree — all descendants of an instance
  // get prefixed keys to avoid React key collisions with the real variant nodes.
  const stack: { id: string; keyPrefix: string; depth: number }[] = [];

  for (let i = 0; i < rootIds.length; i++) {
    const id = rootIds[i]!;
    stack.push({ id, keyPrefix: '', depth: 0 });
  }

  while (stack.length > 0) {
    const { id, keyPrefix, depth } = stack.pop()!;
    const key = `${keyPrefix}${id}`;
    items.push({ id, key, depth });
    const node = nodes.get(id);
    if (!node) continue;
    const childrenIds = resolveChildrenIds(graph, node);
    // Instance children get a prefix that propagates to all descendants
    const childPrefix = hasComponent(node, 'instance') ? `${key}:` : keyPrefix;
    if (childrenIds.length > 0 && !collapsed.has(id)) {
      for (let i = 0; i < childrenIds.length; i++) {
        const childId = childrenIds[i]!;
        stack.push({ id: childId, keyPrefix: childPrefix, depth: depth + 1 });
      }
    }
  }

  return items;
}

/** Flat-list layer tree with drag-and-drop reordering. */
export function LayersTree() {
  const {
    state: { collapsedIds },
    actions: { setCollapsedIds },
  } = useLayersContext();
  useRevealSelection();
  const { getRootIds, getAllNodes, structuralVersion } =
    useSceneWithStructure();

  // Targeted subscription: only re-renders when an instance's variantId
  // changes. structuralVersion handles add/remove/move, but switching variant
  // is a non-structural updateComponent that only bumps `version`.
  const instanceVariantSig = useSceneStore((s) => {
    const g = s.graph;
    if (!g) return '';
    const parts: string[] = [];
    for (const [id, node] of g.getAllNodes()) {
      if (hasComponent(node, 'instance')) {
        parts.push(`${id}:${node.components.instance.variantId}`);
      }
    }
    return parts.join('|');
  });

  const rootIds = getRootIds();
  const allNodes = getAllNodes();

  const { intent, handleDragEnd, getDragGroup, handleDragStart } =
    useLayerDrag(setCollapsedIds);

  const flatItems = useMemo(
    () => buildFlatItems(rootIds, allNodes, collapsedIds, requireGraph()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structuralVersion, collapsedIds, instanceVariantSig],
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
        <div className='flex flex-col gap-0.5 px-2 w-max min-w-full'>
          {flatItems.map(({ id, key, depth }, index) => {
            const node = allNodes.get(id);
            if (!node) return null;

            const isIntoFrame =
              intent?.type === 'into' && intent.frameId === id;
            const insertLineBefore =
              intent?.type === 'before' && intent.targetId === id;
            const insertLineAfter =
              intent?.type === 'after' && intent.targetId === id;

            const prevId = flatItems[index - 1]?.id;
            const isFirstChildOfTargetFrame =
              intent?.type === 'into' &&
              node.parentId === intent.frameId &&
              prevId === intent.frameId;

            return (
              <LayersDragRow
                key={key}
                nodeId={id}
                depth={depth}
                isDropTarget={isIntoFrame}
                insertLineBefore={insertLineBefore || isFirstChildOfTargetFrame}
                insertLineAfter={insertLineAfter}
              />
            );
          })}
        </div>
      </div>
    </DragProvider>
  );
}
