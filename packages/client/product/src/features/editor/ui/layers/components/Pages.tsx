import { useMemo } from 'react';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { usePages, usePageActions } from '@/features/editor/core/hooks';
import { DraggablePageRow } from './DraggablePageRow';
import { usePageDrag } from '../hooks/usePageDrag';
import { useLayersContext } from '../context/LayersContext';

/** Page list with drag reorder, inline rename, and context menu. The
 *  primary add-page entry-point lives on the section header (via
 *  `Layers.AddPageButton`) — this component renders only the rows. */
export function LayersPages() {
  const { pages, activePageId } = usePages();
  const {
    removePage,
    renamePage,
    reorderPages,
    duplicatePage,
    setActivePage,
    getPages,
  } = usePageActions();

  const {
    state: { editingPageId },
    actions: { setEditingPageId },
  } = useLayersContext();

  const pageList = useMemo(() => [...pages], [pages]);

  const { intent, handleDragStart, handleDragEnd } = usePageDrag(
    reorderPages,
    getPages,
  );

  return (
    <div className='flex w-full flex-col gap-0.5' {...REPLAY_PRIVATE}>
      <DragProvider onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        {pageList.map((page) => (
          <DraggablePageRow
            key={page.id}
            pageId={page.id}
            name={page.name}
            isActive={page.id === activePageId}
            isEditing={editingPageId === page.id}
            isLastPage={pageList.length <= 1}
            onActivate={() => setActivePage(page.id)}
            onStartRename={() => setEditingPageId(page.id)}
            onRename={(name) => renamePage(page.id, name)}
            onEditComplete={() => setEditingPageId(null)}
            onDuplicate={() => duplicatePage(page.id)}
            onDelete={() => removePage(page.id)}
            insertLineBefore={
              intent?.type === 'before' && intent.targetId === page.id
            }
            insertLineAfter={
              intent?.type === 'after' && intent.targetId === page.id
            }
          />
        ))}
      </DragProvider>
    </div>
  );
}
