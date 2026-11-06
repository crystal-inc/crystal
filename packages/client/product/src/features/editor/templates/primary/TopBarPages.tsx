import { APP_SHELL_FOREGROUND_Z_INDEX } from '@/shared/app-shell/metrics';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { projectTabStrip } from '@/features/editor/core/editor-tabs/tabStripProjection';
import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import './page-tabs/pageTabs.css';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { usePageActions, usePages } from '@/features/editor/core/hooks/usePage';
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
import {
  requestDocumentPages,
  requestTabPalette,
} from '@/features/editor/core/editor-tabs/tabPalette';
import { useAgentCanvasRuns } from '@/features/agent/hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { AddTabButton } from './page-tabs/AddTabButton';
import { PageTab, type PageTabMenuItem } from './page-tabs/PageTab';
import { SplitDropPreview } from './page-tabs/SplitDropPreview';
import { connectEditorTabStrip } from './page-tabs/tabStripLayout';

const TAB_STRIP_MASK = edgeFadeMask(
  'to right',
  'var(--tab-strip-fade-left, 0px)',
  'var(--tab-strip-fade-right, 0px)',
);

export function TopBarPages() {
  const { tabs, activeTabId } = useEditorTabs();
  const actions = useEditorTabActions();
  const pageActions = usePageActions();
  const { pages: documentPages } = usePages();
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const identity = useWorkspaceViewIdentity();
  const agentRuns = useAgentCanvasRuns(doc);
  const workingPageIds = new Set(agentRuns.flatMap((run) => run.pageIds));
  const { stripRef, zone, detached, onDragStart, onDragEnd, consumedByDrag } =
    useEditorTabDrag();
  useMountEffect(() => {
    if (stripRef.current) return connectEditorTabStrip(stripRef.current);
  });
  const [editing, setEditing] = useState<string | null>(null);
  const { pages, spaces, orderedTabs, shortcutNumbers } = projectTabStrip(
    tabs,
    identity.key,
    documentPages.map((page) => page.id),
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
          className={`${EDITOR_TAB_SLOT_CLASS_NAME} h-full ${ownPage ? '' : 'editor-tab-slot--space'}`}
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
    <div
      ref={stripRef}
      role='tablist'
      aria-label='Open views'
      // The tab fill covers the static tray shadow at their join.
      className='editor-tab-strip pointer-events-auto relative h-full w-full min-w-0'
      style={{ zIndex: APP_SHELL_FOREGROUND_Z_INDEX + 1 }}
    >
      <SplitDropPreview zone={zone} />
      <DragProvider onDragStart={onDragStart} onDragEnd={onDragEnd}>
        <div className='editor-tab-lane editor-tab-lane--pages'>
          <div
            className='editor-tab-viewport'
            style={{
              maskImage: TAB_STRIP_MASK,
              WebkitMaskImage: TAB_STRIP_MASK,
            }}
          >
            <div className='editor-tab-row'>{pages.map(renderTab)}</div>
          </div>
          <AddTabButton
            label='New page'
            onClick={() => void actions.createPage('main')}
          />
        </div>
        <span
          role='separator'
          aria-orientation='vertical'
          className={`editor-tab-divider mx-4 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
        />
        <div className='editor-tab-lane editor-tab-lane--spaces'>
          <div
            role='group'
            aria-label='Spaces'
            hidden={spaces.length === 0}
            className='editor-tab-viewport'
            style={{
              maskImage: TAB_STRIP_MASK,
              WebkitMaskImage: TAB_STRIP_MASK,
            }}
          >
            <div className='editor-tab-row'>{spaces.map(renderTab)}</div>
          </div>
          <AddTabButton
            label='Add new space'
            title='Add new space (⌘T)'
            onClick={requestTabPalette}
          />
        </div>
      </DragProvider>
      {detached ? <DetachedTabChip tab={detached} /> : null}
    </div>
  );
}
