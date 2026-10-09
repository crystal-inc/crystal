import { useState } from 'react';
import { useOpenPageBeside } from '@/features/editor/ui/editor/components/useOpenCanvasBeside';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import type { PageGroupColor, PageStripPage } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import { Plus } from '@repo/ui-kit/icons';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  usePageActions,
  usePageGroupActions,
  usePages,
  usePageStrip,
} from '@/features/editor/core/hooks';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { PageGroupCapsule } from './page-tabs/PageGroupCapsule';
import { PageGroupChip } from './page-tabs/PageGroupChip';
import { PageGroupMenu } from './page-tabs/PageGroupMenu';
import { PageTab } from './page-tabs/PageTab';
import {
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_WIDTH_CLASS_NAME,
} from './page-tabs/styles';
import { TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME } from './topBarStyles';
import { usePageTabDrag } from './page-tabs/usePageTabDrag';
import { usePageTabSelection } from './page-tabs/usePageTabSelection';

export function TopBarPages() {
  const doc = useWorkspaceDoc();
  const editorSpace = useEditorSpace();
  const openPageBeside = useOpenPageBeside();
  const { pages, activePageId } = usePages();
  const { entries } = usePageStrip();
  const { addPage, removePages, renamePage, duplicatePage, setActivePage } =
    usePageActions();
  const {
    createGroup,
    renameGroup,
    setGroupColor,
    ungroup,
    movePages,
    moveGroup,
  } = usePageGroupActions();
  const [editingPage, setEditingPage] = useState<{
    id: string;
    width: number;
  } | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);

  const collapsed = usePageGroupCollapseStore((state) => state.collapsed);
  const setCollapsed = usePageGroupCollapseStore((state) => state.setCollapsed);
  const setWorkspaceId = usePageGroupCollapseStore(
    (state) => state.setWorkspaceId,
  );
  useMountEffect(() => setWorkspaceId(doc.id));

  const { selectedIds, isSelected, handleTabClick, narrowTo, clear } =
    usePageTabSelection(entries, collapsed);
  const {
    stripRef,
    target,
    getDragGroup,
    handleDragStart,
    handleDragEnd,
    consumedByDrag,
  } = usePageTabDrag({ entries, selectedIds, movePages, moveGroup });

  const menuTargets = (pageId: string): readonly string[] =>
    isSelected(pageId) && selectedIds.length > 0 ? selectedIds : [pageId];

  const groupSelection = async (pageId: string) => {
    try {
      const groupId = await createGroup('Group', menuTargets(pageId));
      clear();
      setEditingGroupId(groupId);
    } catch (error) {
      console.error('Group pages failed:', error);
    }
  };

  const startGroupRename = (groupId: string) => {
    setCollapsed(groupId, false);
    setEditingGroupId(groupId);
  };

  const startPageRename = (pageId: string) => {
    const tab = Array.from(
      stripRef.current?.querySelectorAll<HTMLElement>('[data-page-tab-id]') ??
        [],
    ).find((candidate) => candidate.dataset.pageTabId === pageId);
    const measuredWidth = tab?.getBoundingClientRect().width ?? 0;
    if (measuredWidth <= 0) return false;
    setEditingPage({
      id: pageId,
      width: measuredWidth,
    });
    return true;
  };

  const renderTab = (page: PageStripPage, grouped = false) => {
    const targets = menuTargets(page.id);
    const active =
      page.id === activePageId &&
      editorSpace?.layout.maximizedPaneId !== 'side';
    const editing = editingPage?.id === page.id;
    const frozenWidth = editing ? editingPage.width : null;
    return (
      <ContextMenu key={page.id}>
        <ContextMenu.Trigger
          className={cn('h-full', PAGE_TAB_WIDTH_CLASS_NAME)}
          style={
            frozenWidth === null
              ? undefined
              : {
                  width: frozenWidth,
                  minWidth: frozenWidth,
                  maxWidth: frozenWidth,
                  flexBasis: frozenWidth,
                  flexGrow: 0,
                  flexShrink: 0,
                }
          }
        >
          <PageTab
            id={page.id}
            name={page.name}
            active={active}
            workSurfaceCandidate={active && !grouped}
            selected={isSelected(page.id)}
            editing={editing}
            insertBefore={
              target?.kind === 'before' && target.entityId === page.id
            }
            insertAfter={
              target?.kind === 'after' && target.entityId === page.id
            }
            onDelete={
              // Same targets and same guard as the menu's Delete: one rule for
              // what a page tab's destructive action acts on. Undoable, so the
              // control needs no confirmation of its own.
              pages.length > targets.length
                ? () => removePages(targets)
                : undefined
            }
            onActivate={(event) => {
              if (consumedByDrag()) return;
              if (editorSpace?.layout.maximizedPaneId)
                editorSpace.activateMain();
              const consumed = handleTabClick(page.id, event);
              if (!consumed) setActivePage(page.id);
            }}
            onContextMenu={() => {
              if (!isSelected(page.id)) narrowTo(page.id);
            }}
            onStartRename={() => startPageRename(page.id)}
            onRename={(next) => {
              if (next && next !== page.name) renamePage(page.id, next);
            }}
            onEditComplete={() => setEditingPage(null)}
          />
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          {editorSpace ? (
            <ContextMenu.Item onSelect={() => openPageBeside(page.id)}>
              Open beside main
            </ContextMenu.Item>
          ) : null}
          <ContextMenu.Item onSelect={() => void groupSelection(page.id)}>
            {`Group ${targets.length} page${targets.length === 1 ? '' : 's'}`}
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item
            onSelect={() => startPageRename(page.id)}
            disabled={targets.length > 1}
          >
            Rename
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => void duplicatePage(page.id)}>
            Duplicate
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item
            onSelect={() => removePages(targets)}
            destructive
            disabled={pages.length <= targets.length}
          >
            Delete
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  };

  return (
    <div
      ref={stripRef}
      role='tablist'
      aria-label='Pages'
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) clear();
      }}
      className='pointer-events-auto -mb-px flex h-[calc(100%+1px)] min-w-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden pb-[7px] pt-[6px]'
    >
      <DragProvider
        getDragGroup={getDragGroup}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        {entries.map((entry) => {
          if (entry.kind === 'page') return renderTab(entry.page);

          const { group } = entry;
          const isCollapsed = Boolean(collapsed[group.id]);
          const activeMember =
            editorSpace?.layout.maximizedPaneId === 'side'
              ? undefined
              : entry.pages.find((page) => page.id === activePageId);
          const dropActive =
            target?.kind === 'into-group' && target.groupId === group.id;
          const groupMenuProps = {
            collapsed: isCollapsed,
            onRename: () => startGroupRename(group.id),
            onSetColor: (color: PageGroupColor) =>
              setGroupColor(group.id, color),
            onToggleCollapse: () => setCollapsed(group.id, !isCollapsed),
            onUngroup: () => ungroup(group.id),
            onDeletePages: () =>
              removePages(entry.pages.map((page) => page.id)),
            disableDelete: pages.length <= entry.pages.length,
          };

          if (isCollapsed) {
            return (
              <PageGroupMenu key={group.id} {...groupMenuProps}>
                <PageGroupChip
                  groupId={group.id}
                  name={group.name}
                  activePageName={activeMember?.name ?? null}
                  dropActive={dropActive}
                  insertBefore={
                    target?.kind === 'before' && target.entityId === group.id
                  }
                  insertAfter={
                    target?.kind === 'after' && target.entityId === group.id
                  }
                  ignoreClick={consumedByDrag}
                  onExpand={() => setCollapsed(group.id, false)}
                  onStartRename={() => startGroupRename(group.id)}
                />
              </PageGroupMenu>
            );
          }

          return (
            <PageGroupMenu key={group.id} {...groupMenuProps}>
              <PageGroupCapsule
                groupId={group.id}
                name={group.name}
                editing={editingGroupId === group.id}
                dropActive={dropActive}
                insertBefore={
                  target?.kind === 'before' && target.entityId === group.id
                }
                insertAfter={
                  target?.kind === 'after' && target.entityId === group.id
                }
                ignoreClick={consumedByDrag}
                onCollapse={() => setCollapsed(group.id, true)}
                onStartRename={() => startGroupRename(group.id)}
                onRename={(next) => {
                  if (next && next !== group.name) renameGroup(group.id, next);
                }}
                onEditComplete={() => setEditingGroupId(null)}
              >
                {entry.pages.map((page) => renderTab(page, true))}
              </PageGroupCapsule>
            </PageGroupMenu>
          );
        })}
      </DragProvider>

      <button
        type='button'
        aria-label='Add page'
        title='Add page'
        onClick={() => {
          editorSpace?.activateMain();
          void addPage().catch((error) =>
            console.error('Add page failed:', error),
          );
        }}
        className={cn(
          TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <Plus aria-hidden='true' size={14} />
      </button>
    </div>
  );
}
