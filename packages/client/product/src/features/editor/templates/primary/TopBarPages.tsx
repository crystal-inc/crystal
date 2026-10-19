import { PageAgentWorkIndicator } from '@/features/agent/ui/PageAgentWorkIndicator';
import { Fragment, useCallback, useState } from 'react';
import { resolveSplitDropZone } from '@/features/editor/core/editor-space/splitDropZone';
import { WORK_SURFACE_PANE_INSET } from '@/shared/app-shell/metrics';
import { SplitDropPreview } from './page-tabs/SplitDropPreview';
import { useOpenPageBeside } from '@/features/editor/ui/editor/components/useOpenCanvasBeside';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import type {
  PageGroupColor,
  PageStripEntry,
  PageStripPage,
} from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import { Plus } from '@repo/ui-kit/icons';
import { notify } from '@repo/ui-kit/feedback/notify';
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
import { PageTab, type PageTabSplit } from './page-tabs/PageTab';
import { SplitTabSideHalf } from './page-tabs/SplitTabSideHalf';
import { PagesMenu } from './page-tabs/PagesMenu';
import { useOpenPageTabs } from '@/features/editor/core/hooks/useOpenPageTabs';
import { pairPagesForSplit } from '@/features/editor/core/operations/pages/pairPagesForSplit';
import {
  PAGE_SPLIT_TAB_WIDTH_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_WIDTH_CLASS_NAME,
} from './page-tabs/styles';
import { useActiveEditorPane } from '@/features/editor/core/workspace/useActiveEditorPane';
import { pageEditorSpaceAnchor } from '@/features/editor/core/workspace/usePageEditorSpaceAnchor';
import { TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME } from './topBarStyles';
import { usePageTabDrag } from './page-tabs/usePageTabDrag';
import { usePageTabSelection } from './page-tabs/usePageTabSelection';

export function TopBarPages() {
  const doc = useWorkspaceDoc();
  const editorSpace = useEditorSpace();
  const openPageBeside = useOpenPageBeside();
  const activePane = useActiveEditorPane();
  const { pages, activePageId } = usePages();
  const { entries: allEntries } = usePageStrip();
  // The strip holds the pages this reader has OPEN; the pages list at its end
  // holds every page. A group shows only its open members, and only while it
  // has any.
  const openTabs = useOpenPageTabs();
  const entries = allEntries.flatMap<PageStripEntry>((entry) => {
    if (entry.kind === 'page')
      return openTabs.isOpen(entry.page.id) ? [entry] : [];
    const pages = entry.pages.filter((page) => openTabs.isOpen(page.id));
    return pages.length > 0 ? [{ ...entry, pages }] : [];
  });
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

  const { selectedIds, isSelected, handleTabClick, clear } =
    usePageTabSelection(entries, collapsed);
  /**
   * A tab dropped on the canvas makes a split with its neighbour: Main takes
   * the page the pairing gives it, and the side opens the other — or opens
   * empty, to choose a canvas or a browser, when there is no other.
   */
  const splitWithPage = (pageId: string, pane: 'main' | 'side') => {
    if (!editorSpace) return;
    const pair = pairPagesForSplit(openTabs.visibleIds, pageId, pane);
    // Main first: the split belongs to the page Main shows when it opens.
    editorSpace.activateMain();
    openTabs.show(pair.main);
    if (pair.side) openPageBeside(pair.side);
    else editorSpace.openTools();
  };

  const workArea = editorSpace?.workArea;
  const paneLayout = editorSpace?.layout;
  const resolveSplitDrop = useCallback(
    (pointer: { x: number; y: number }) =>
      workArea
        ? resolveSplitDropZone(
            pointer,
            workArea,
            paneLayout,
            WORK_SURFACE_PANE_INSET,
          )
        : null,
    [paneLayout, workArea],
  );
  const {
    stripRef,
    target,
    splitZone,
    getDragGroup,
    handleDragStart,
    handleDragEnd,
    consumedByDrag,
  } = usePageTabDrag({
    entries,
    selectedIds,
    movePages,
    moveGroup,
    // Pulling a page down onto the canvas makes a split — the split gesture —
    // wherever the editor space can hold one.
    ...(editorSpace ? { resolveSplitDrop, onSplitDrop: splitWithPage } : {}),
  });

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

  /** Deleting happens only in the pages list; it is undoable, and says so. */
  const deletePage = (pageId: string) => {
    const page = pages.find((candidate) => candidate.id === pageId);
    if (!page) return;
    removePages(
      [pageId],
      pageId === activePageId
        ? openTabs.neighbor(pageId, new Set([pageId]))
        : null,
    );
    notify(`Deleted “${page.name}”`, {
      button: {
        text: 'Undo',
        action: () => {
          if (doc.undo.peekUndoLabel() === 'Delete pages') doc.undo.undo();
        },
      },
    });
  };

  /** A new page opens as a tab beside the active one, ready to be named. */
  const createPage = () => {
    editorSpace?.activateMain();
    void addPage()
      .then((id) => requestAnimationFrame(() => startPageRename(id)))
      .catch((error) => console.error('Add page failed:', error));
  };

  const sidePane = editorSpace?.sidePane;
  /** The page a split was made on — its tab is followed by the split tab. */
  const ownsSplit = (pageId: string) =>
    !!editorSpace &&
    !!sidePane &&
    sidePane.tabs.length > 0 &&
    editorSpace.layout.maximizedPaneId !== 'main' &&
    (sidePane.anchor === null
      ? pageId === activePageId
      : sidePane.anchor === pageEditorSpaceAnchor(doc.id, pageId));
  /** The split is what is on screen: its page is active and the side shows. */
  const splitOnScreen =
    activePageId !== null &&
    ownsSplit(activePageId) &&
    !!sidePane &&
    !sidePane.hidden &&
    editorSpace?.layout.maximizedPaneId === null;

  /** Brings the split back: its page on Main, the side pane shown. */
  const showSplit = (pageId: string) => {
    // The page first — the side pane re-anchors to wherever Main is.
    setActivePage(pageId);
    editorSpace?.show();
  };

  /**
   * The split tab: the split's page and the view beside it, as one tab of its
   * own, placed right after that page's tab. The page keeps its own tab — the
   * page alone — and so does a page opened beside it.
   */
  const renderSplitTab = (page: PageStripPage, grouped: boolean) => {
    const active = splitOnScreen && page.id === activePageId;
    const split: PageTabSplit = {
      mainActive: active && activePane === 'main',
      side: (connected) => (
        <SplitTabSideHalf
          connected={connected}
          active={active && activePane === 'side'}
          onBeforeSelect={active ? undefined : () => showSplit(page.id)}
        />
      ),
    };
    return (
      <span
        key={`split:${page.id}`}
        className={cn('h-full', PAGE_SPLIT_TAB_WIDTH_CLASS_NAME)}
      >
        <PageTab
          id={`split:${page.id}`}
          isPage={false}
          name={page.name}
          workIndicator={
            <PageAgentWorkIndicator document={doc} pageId={page.id} />
          }
          active={active}
          workSurfaceCandidate={active && !grouped}
          selected={false}
          editing={false}
          insertBefore={false}
          insertAfter={false}
          closeLabel='Close split'
          onClose={() => {
            for (const view of sidePane?.tabs ?? [])
              editorSpace?.close(view.adapter.descriptor.viewId);
          }}
          split={split}
          onActivate={() => {
            if (consumedByDrag()) return;
            showSplit(page.id);
            // The page half is Main's: it hands Main the keyboard.
            editorSpace?.activateMain();
          }}
          onContextMenu={() => undefined}
          onStartRename={() => undefined}
          onRename={() => undefined}
          onEditComplete={() => undefined}
        />
      </span>
    );
  };

  const renderTab = (page: PageStripPage, grouped = false) => {
    const pageTab = renderPageTab(page, grouped);
    return ownsSplit(page.id) ? (
      <Fragment key={page.id}>
        {pageTab}
        {renderSplitTab(page, grouped)}
      </Fragment>
    ) : (
      pageTab
    );
  };

  const renderPageTab = (page: PageStripPage, grouped: boolean) => {
    const targets = menuTargets(page.id);
    // The page alone is on screen — not while the split it owns is.
    const active =
      page.id === activePageId &&
      editorSpace?.layout.maximizedPaneId !== 'side' &&
      !(splitOnScreen && ownsSplit(page.id));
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
            workIndicator={
              <PageAgentWorkIndicator document={doc} pageId={page.id} />
            }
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
            onClose={
              // Same targets and same guard as the menu's Close: one rule for
              // what a tab's close control acts on. Closing never deletes —
              // the pages list is where a page is removed.
              openTabs.canClose(targets)
                ? () => openTabs.close(targets)
                : undefined
            }
            onActivate={(event) => {
              if (consumedByDrag()) return;
              // A page tab is Main's: choosing one restores Main from a
              // maximized side pane. Leaving the split's page hands the
              // keyboard back to Main too, but that is the editor space's rule,
              // kept wherever the page changes.
              if (editorSpace?.layout.maximizedPaneId)
                editorSpace.activateMain();
              // The page's own tab shows the page ALONE: the split it owns
              // steps aside until its own tab is chosen.
              if (ownsSplit(page.id) && sidePane && !sidePane.hidden)
                editorSpace?.hide();
              const consumed = handleTabClick(page.id, event);
              if (!consumed) setActivePage(page.id);
            }}
            onContextMenu={() => {
              // A menu opened outside the selection acts on this tab alone;
              // the selection is dropped rather than replaced, so no mark is
              // left behind when the menu closes.
              if (!isSelected(page.id)) clear();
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
            onSelect={() => openTabs.close(targets)}
            disabled={!openTabs.canClose(targets)}
          >
            {targets.length > 1 ? `Close ${targets.length} tabs` : 'Close tab'}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  };

  return (
    <div className='pointer-events-auto flex h-full min-w-0 items-center gap-1.5'>
      <div
        ref={stripRef}
        role='tablist'
        aria-label='Pages'
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) clear();
        }}
        className='-mb-px flex h-[calc(100%+1px)] min-w-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden pb-[7px] pt-[6px]'
      >
        <SplitDropPreview zone={splitZone} />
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
              onClosePages: () =>
                openTabs.close(entry.pages.map((page) => page.id)),
              disableClose: !openTabs.canClose(
                entry.pages.map((page) => page.id),
              ),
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
                    if (next && next !== group.name)
                      renameGroup(group.id, next);
                  }}
                  onEditComplete={() => setEditingGroupId(null)}
                >
                  {entry.pages.map((page) => renderTab(page, true))}
                </PageGroupCapsule>
              </PageGroupMenu>
            );
          })}
        </DragProvider>
      </div>
      {/* Outside the scrolling strip, so they stay at its end however many
          tabs are open. */}
      <button
        type='button'
        aria-label='Add page'
        title='Add page'
        onClick={createPage}
        className={cn(
          TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <Plus aria-hidden='true' size={14} />
      </button>
      <PagesMenu
        entries={allEntries}
        workIndicator={(pageId) => (
          <PageAgentWorkIndicator document={doc} pageId={pageId} />
        )}
        activePageId={activePageId}
        isOpen={openTabs.isOpen}
        onShow={(pageId) => {
          editorSpace?.activateMain();
          openTabs.show(pageId);
        }}
        onDuplicate={(pageId) => void duplicatePage(pageId)}
        onDelete={pages.length > 1 ? deletePage : undefined}
        onAddPage={createPage}
      />
    </div>
  );
}
