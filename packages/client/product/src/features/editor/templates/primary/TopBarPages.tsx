import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { projectTabStrip } from '@/features/editor/core/editor-tabs/tabStripProjection';
import { useState } from 'react';
import './page-tabs/pageTabs.css';
import { Plus } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { usePageActions } from '@/features/editor/core/hooks/usePage';
import { useEditorTabShortcuts } from '@/features/editor/core/hooks/useEditorTabShortcuts';
import {
  EDITOR_TAB_SLOT_CLASS_NAME,
  useEditorTabDrag,
} from '@/features/editor/core/hooks/useEditorTabDrag';
import { DetachedTabChip } from './page-tabs/DetachedTabChip';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  mainViewResource,
  type EditorTab,
} from '@/features/editor/core/editor-tabs/editorTabs';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { TOP_BAR_SEPARATOR_CLASS_NAME } from './topBarStyles';
import { requestDocumentPages } from '@/features/editor/core/editor-tabs/tabPalette';
import { useAgentCanvasRuns } from '@/features/agent/hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { AddSpaceButton } from './page-tabs/AddSpaceButton';
import { PageTab, type PageTabMenuItem } from './page-tabs/PageTab';
import { SplitDropPreview } from './page-tabs/SplitDropPreview';
import {
  PAGE_TAB_INACTIVE_WIDTH_CLASS_NAME,
  PAGE_TAB_WIDTH_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
} from './page-tabs/styles';

const TAB_STRIP_MASK = edgeFadeMask(
  'to right',
  'var(--tab-strip-fade-left, 0px)',
  'var(--tab-strip-fade-right, 0px)',
);

export function TopBarPages() {
  const { tabs, activeTabId } = useEditorTabs();
  const actions = useEditorTabActions();
  const pageActions = usePageActions();
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const identity = useWorkspaceViewIdentity();
  const agentRuns = useAgentCanvasRuns(doc);
  const workingPageIds = new Set(agentRuns.flatMap((run) => run.pageIds));
  const { stripRef, zone, detached, onDragStart, onDragEnd, consumedByDrag } =
    useEditorTabDrag();
  const [editing, setEditing] = useState<string | null>(null);
  const { pages, spaces, orderedTabs, shortcutNumbers } = projectTabStrip(
    tabs,
    identity.key,
    doc.getPages().map((page) => page.id),
    activeTabId,
  );
  const showShortcuts = useEditorTabShortcuts(
    (number) => {
      const tab = orderedTabs[number - 1];
      if (!tab) return false;
      actions.activate(tab);
      return true;
    },
    // ⌘W closes a space — a browser or a split. A page stays: its tab is
    // the page itself, removed only by deleting it.
    () => {
      const active = spaces.find((tab) => tab.id === activeTabId);
      if (active) actions.close([active.id]);
    },
  );
  /** A split's two views, in the order they sit on screen. */
  const splitSegments = (tab: EditorTab): [string, string] | undefined => {
    if (tab.resource.kind !== 'split') return undefined;
    const pane = editor?.getPaneForAnchor(editorTabAnchor(tab));
    const content = pane?.tabs.find(
      (value) => value.adapter.descriptor.viewId === pane.activeViewId,
    );
    const second =
      content && content.adapter.descriptor.resource.kind !== 'tools'
        ? content.adapter.getMetadata?.().title || content.title || 'View'
        : 'Choose…';
    return tab.resource.mainSide === 'left'
      ? [tab.title, second]
      : [second, tab.title];
  };
  /** A split reads as its two views, in the order they sit on screen. */
  const splitTitle = (tab: EditorTab) => {
    if (tab.resource.kind !== 'split') return tab.title;
    const pane = editor?.getPaneForAnchor(editorTabAnchor(tab));
    const content = pane?.tabs.find(
      (value) => value.adapter.descriptor.viewId === pane.activeViewId,
    );
    const second =
      content && content.adapter.descriptor.resource.kind !== 'tools'
        ? content.adapter.getMetadata?.().title || content.title
        : null;
    if (!second) return tab.title;
    return tab.resource.mainSide === 'left'
      ? `${tab.title} · ${second}`
      : `${second} · ${tab.title}`;
  };
  /**
   * A split's own menu: each half, named by the side it sits on, can be
   * replaced with another view or closed, leaving the other alone.
   */
  const splitMenuItems = (tab: EditorTab): PageTabMenuItem[] => {
    if (tab.resource.kind !== 'split') return [];
    const mainSide = tab.resource.mainSide;
    const hasSecond = actions.splitHasSecondView(tab);
    const halves = (['left', 'right'] as const).map((side) => ({
      side,
      half: side === mainSide ? ('main' as const) : ('second' as const),
    }));
    return [
      ...halves.map(({ side, half }) => ({
        label: `Replace ${side} view`,
        onSelect: () => actions.replaceSplitView(tab, half),
        // An empty half is already choosing; Main is replaced by handing it
        // to the second view, so that needs one.
        disabled: !hasSecond,
      })),
      ...halves.map(({ side, half }) => ({
        label: `Close ${side} view`,
        onSelect: () => actions.closeSplitView(tab, half),
        // Closing Main keeps the second view, so there must be one.
        disabled: half === 'main' && !hasSecond,
      })),
      { label: 'Close split', onSelect: () => actions.close([tab.id]) },
    ];
  };
  const renderTab = (tab: EditorTab) => {
    const resource = tab.resource;
    const active = tab.id === activeTabId;
    const shortcutNumber = shortcutNumbers.get(tab.id);
    const editable =
      resource.kind === 'canvas' &&
      editorTabWorkspaceKey(resource) === identity.key;
    const main = mainViewResource(tab);
    const showsDocumentPage =
      main.kind === 'canvas' && editorTabWorkspaceKey(main) === identity.key;
    // A page of another workspace sits among the spaces, named with its file.
    const name =
      resource.kind === 'split'
        ? splitTitle(tab)
        : resource.kind === 'canvas' && !editable && tab.workspaceName
          ? `${tab.workspaceName} / ${tab.title}`
          : tab.title;
    // A page of this document is renamed or deleted, never just hidden: its
    // tab stays in the strip for as long as the page exists.
    const ownPage = editable && resource.kind === 'canvas' ? resource : null;
    const deletePage = ownPage
      ? () => {
          if (doc.getPages().length <= 1) return;
          pageActions.removePage(ownPage.pageId);
          actions.close([tab.id]);
        }
      : null;
    const splitMenu = resource.kind === 'split' ? splitMenuItems(tab) : null;
    return (
      <ContextMenu key={tab.id}>
        <ContextMenu.Trigger
          // The active tab's shoulders reach 12px past its edges; the margin
          // keeps the titles and controls beside it clear of them.
          className={`${EDITOR_TAB_SLOT_CLASS_NAME} h-full ${active ? 'mx-2' : ''} ${resource.kind === 'split' ? (active ? 'w-max min-w-[94px] max-w-[260px] flex-[0_1_auto]' : 'w-max min-w-0 max-w-[260px] flex-[0_1_auto]') : active || editing === tab.id ? PAGE_TAB_WIDTH_CLASS_NAME : PAGE_TAB_INACTIVE_WIDTH_CLASS_NAME}`}
        >
          <PageTab
            id={tab.id}
            name={name}
            segments={splitSegments(tab)}
            shortcut={
              shortcutNumber !== undefined
                ? { number: shortcutNumber, showHint: showShortcuts }
                : undefined
            }
            active={active}
            workSurfaceCandidate={active}
            editing={editing === tab.id}
            workIndicator={
              ownPage && workingPageIds.has(ownPage.pageId) ? (
                <AgentWorkIndicator
                  className='agent-page-loader'
                  data-agent-page={ownPage.pageId}
                />
              ) : null
            }
            onActivate={() => {
              if (!consumedByDrag()) actions.activate(tab);
            }}
            {...(deletePage
              ? {
                  menu: [
                    { label: 'Rename', onSelect: () => setEditing(tab.id) },
                    {
                      label: 'Delete page',
                      onSelect: deletePage,
                      disabled: doc.getPages().length <= 1,
                    },
                  ],
                }
              : { onClose: () => actions.close([tab.id]) })}
            onStartRename={() => {
              if (editable) setEditing(tab.id);
            }}
            onRename={(name) => {
              if (editable && resource.kind === 'canvas')
                actions.rename(resource.pageId, name);
            }}
            onEditComplete={() => setEditing(null)}
          />
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          {showsDocumentPage ? (
            <ContextMenu.Item onSelect={requestDocumentPages}>
              Manage pages…
            </ContextMenu.Item>
          ) : null}
          {resource.kind === 'canvas' ? (
            <ContextMenu.Item
              onSelect={() =>
                actions.openPage(
                  resource.workspaceId,
                  resource.pageId,
                  tab.title,
                  tab.workspaceName,
                  'side',
                  resource.reference,
                )
              }
            >
              Open in split
            </ContextMenu.Item>
          ) : null}
          {editable && resource.kind === 'canvas' ? (
            <>
              <ContextMenu.Item onSelect={() => setEditing(tab.id)}>
                Rename
              </ContextMenu.Item>
              <ContextMenu.Item
                onSelect={() => void actions.duplicate(resource.pageId)}
              >
                Duplicate
              </ContextMenu.Item>
              <ContextMenu.Separator />
            </>
          ) : null}
          {splitMenu ? (
            splitMenu.map((item) => (
              <ContextMenu.Item
                key={item.label}
                onSelect={item.onSelect}
                disabled={item.disabled}
              >
                {item.label}
              </ContextMenu.Item>
            ))
          ) : deletePage ? (
            <ContextMenu.Item
              onSelect={deletePage}
              disabled={doc.getPages().length <= 1}
            >
              Delete page
            </ContextMenu.Item>
          ) : (
            <ContextMenu.Item onSelect={() => actions.close([tab.id])}>
              Close tab
            </ContextMenu.Item>
          )}
        </ContextMenu.Content>
      </ContextMenu>
    );
  };
  return (
    <div className='editor-tab-strip pointer-events-auto h-full w-full min-w-0'>
      <div
        ref={stripRef}
        role='tablist'
        aria-label='Open views'
        style={{ maskImage: TAB_STRIP_MASK, WebkitMaskImage: TAB_STRIP_MASK }}
        className='editor-tab-viewport'
      >
        <SplitDropPreview zone={zone} />
        <DragProvider onDragStart={onDragStart} onDragEnd={onDragEnd}>
          {pages.map(renderTab)}
          <button
            type='button'
            title='New page'
            onClick={() => void actions.createPage('main')}
            // An inactive tab's 4px lead less the plus glyph's ~3px inset, so
            // "New page" sits 36px after the last title, like every title.
            className={`flex h-[30px] shrink-0 items-center gap-1.5 rounded-[9px] pr-2 pl-px text-label font-[420] whitespace-nowrap text-app-label-faint transition-colors hover:text-foreground ${PAGE_STRIP_FOCUS_RING_CLASS_NAME}`}
          >
            <Plus size={14} strokeWidth={1.75} aria-hidden='true' />
            New page
          </button>
          {/* Pages on the left, everything else — splits, browsers — on
              the right, each list ending in its own "add". */}
          <span
            role='separator'
            aria-orientation='vertical'
            className={`mx-4 shrink-0 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
          />
          {spaces.length ? (
            <div role='group' aria-label='Spaces' className='contents'>
              {spaces.map(renderTab)}
            </div>
          ) : null}
          <AddSpaceButton />
        </DragProvider>
      </div>
      {detached ? <DetachedTabChip tab={detached} /> : null}
    </div>
  );
}
