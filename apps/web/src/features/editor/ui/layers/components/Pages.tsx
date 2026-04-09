import { useState, useMemo, useCallback } from 'react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { usePages, usePageActions } from '@/features/editor/core/hooks';
import { DraggablePageRow } from './DraggablePageRow';
import { usePageDrag } from '../hooks/usePageDrag';

/** Page list with drag reorder, inline rename, and context menu. */
export function LayersPages() {
  const { pages, activePageId } = usePages();
  const {
    addPage,
    removePage,
    renamePage,
    reorderPages,
    duplicatePage,
    setActivePage,
    getPages,
  } = usePageActions();

  const [editingPageId, setEditingPageId] = useState<string | null>(null);

  const pageList = useMemo(() => [...pages], [pages]);

  const { intent, handleDragStart, handleDragEnd } = usePageDrag(
    reorderPages,
    getPages,
  );

  const handleAddPage = useCallback(() => {
    addPage();
    // addPage() is sync — read fresh pages list immediately via getter
    const newPages = getPages();
    const lastPage = newPages[newPages.length - 1];
    if (lastPage) {
      setActivePage(lastPage.id);
      setEditingPageId(lastPage.id);
    }
  }, [addPage, setActivePage, getPages]);

  return (
    <div className="flex flex-col gap-px">
      <DragProvider
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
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

      <button
        type="button"
        onClick={handleAddPage}
        className="text-left py-1 px-2 mx-2 rounded-md text-[11px] text-foreground-muted cursor-pointer hover:bg-foreground/4"
      >
        + Add page
      </button>
    </div>
  );
}
