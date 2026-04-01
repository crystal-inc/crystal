import { useState, useMemo, useCallback, useEffect } from 'react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import type { DragEndEvent } from '@repo/ui-kit/list/drag';
import { usePages, usePageActions } from '@/features/editor/core/hooks';
import { DraggablePageRow } from './DraggablePageRow';
import { PageDragController } from '@/features/editor/core/utils/PageDragController';
import type { PageDropIntent } from '@/features/editor/core/utils/PageDragController';

/** Page list with drag reorder, inline rename, and context menu. */
export function LayersPages() {
  const { pages, activePageId, structuralVersion, version } = usePages();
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
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [intent, setIntent] = useState<PageDropIntent>(null);

  const pageList = useMemo(() => [...pages], [structuralVersion, version]);

  const controller = useMemo(
    () =>
      new PageDragController({
        rowAttribute: 'data-page-id',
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
      if (!committed) return;

      // Use getPages() for fresh data — avoids stale closure from render-cycle pages
      const currentOrder = getPages().map((p) => p.id);
      const sourceId = event.sourceId;
      const filtered = currentOrder.filter((id) => id !== sourceId);
      const targetIdx = filtered.indexOf(committed.targetId);
      if (targetIdx === -1) return;

      const insertIdx =
        committed.type === 'before' ? targetIdx : targetIdx + 1;
      const newOrder = [
        ...filtered.slice(0, insertIdx),
        sourceId,
        ...filtered.slice(insertIdx),
      ];
      reorderPages(newOrder);
    },
    [controller, reorderPages, getPages],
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
        onDragStart={({ sourceId }) => setDraggingId(sourceId)}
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
