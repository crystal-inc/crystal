import {
  useCodeModeCanvasVisible,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { isCodeDesignTab } from '@/features/editor/core/code-mode/useCodeModeDockActions';
import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { APP_SHELL_FOREGROUND_Z_INDEX } from '@/shared/app-shell/metrics';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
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
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { isPanelSpacePane } from '@/features/editor/core/editor-space/panelSpacePanes';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceEditable } from '@/features/editor/core/hooks/useWorkspaceEditable';
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  isPanelSpace,
  mainViewResource,
  NEW_SPACE_TITLE,
  type EditorTab,
} from '@/features/editor/core/editor-tabs/editorTabs';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { TOP_BAR_SEPARATOR_CLASS_NAME } from './topBarStyles';
import { requestDocumentPages } from '@/features/editor/core/editor-tabs/tabPalette';
import { useAgentCanvasRuns } from '@/features/agent/hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { AddTabButton } from './page-tabs/AddTabButton';
import { PageTab } from './page-tabs/PageTab';
import type { TabOption } from '@/features/editor/ui/editor/components/TabOptionsMenu';
import { SpaceDockPreview } from '@/features/editor/ui/editor/components/SpaceDockPreview';
import { connectEditorTabStrip } from './page-tabs/tabStripLayout';

const TAB_STRIP_MASK = edgeFadeMask(
  'to right',
  'var(--tab-strip-fade-left, 0px)',
  'var(--tab-strip-fade-right, 0px)',
);

export function TopBarPages() {
  const { tabs, activeTabId } = useEditorTabs();
  const actions = useEditorTabActions();
  const code = useEditorMode() === 'code';
  const canvasVisible = useCodeModeCanvasVisible();
  const identity = useWorkspaceViewIdentity();
  const { activate } = actions;
  const pageActions = usePageActions();
  const { pages: documentPages } = usePages();
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const canEdit = useWorkspaceEditable(doc);
  const agentRuns = useAgentCanvasRuns(doc);
  const workingPageIds = new Set(agentRuns.flatMap((run) => run.pageIds));
  const {
    stripRef,
    dockCards,
    pipHit,
    detached,
    cardScale,
    tabRef,
    onDragStart,
    onDragEnd,
  } = useEditorTabDrag();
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
      activate(tab);
      return true;
    },
    // ⌘W closes a space — a browser or a split. A page stays: its tab is
    // the page itself, removed only by deleting it.
    () => {
      if (code) return;
      const active = spaces.find((tab) => tab.id === activeTabId);
      if (isPanelSpace(active?.resource)) actions.closeSpaceTab();
      else if (active) actions.close([active.id]);
    },
    actions.openSpace,
  );
  /** A split's two views, in the order they sit on screen. */
  const splitSegments = (tab: EditorTab): [string, string] | undefined => {
    if (tab.resource.kind !== 'split' || isPanelSpace(tab.resource))
      return undefined;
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
    if (tab.resource.kind !== 'split' || isPanelSpace(tab.resource))
      return tab.title;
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
  const splitMenuItems = (tab: EditorTab): TabOption[] => {
    if (tab.resource.kind !== 'split' || isPanelSpace(tab.resource)) return [];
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
    const active =
      tab.id === activeTabId &&
      (!code || (canvasVisible && isCodeDesignTab(tab)));
    const shortcutNumber = shortcutNumbers.get(tab.id);
    const editable =
      resource.kind === 'canvas' &&
      editorTabWorkspaceKey(resource) === identity.key;
    const spaceEditable = isPanelSpace(resource);
    const spacePanes = spaceEditable
      ? (editor?.panes.filter(
          (pane) =>
            isPanelSpacePane(pane.id) && pane.anchor === editorTabAnchor(tab),
        ) ?? [])
      : undefined;
    // Older Spaces kept their generated browser title in the same field as a rename.
    const autoTitle =
      spaceEditable &&
      (resource.autoTitle ??
        (tab.title === NEW_SPACE_TITLE ||
          tab.title === 'Browser' ||
          spacePanes?.some((pane) =>
            pane.tabs.some(
              (view) => view.adapter.browser?.codeProject?.name === tab.title,
            ),
          )));
    const spaceViews = autoTitle
      ? spacePanes?.flatMap((pane) => {
          const view = pane.tabs.find(
            ({ adapter }) => adapter.descriptor.viewId === pane.activeViewId,
          );
          return view ? [view] : [];
        })
      : undefined;
    const main = mainViewResource(tab);
    const showsDocumentPage =
      main.kind === 'canvas' && editorTabWorkspaceKey(main) === identity.key;
    // A page of another workspace sits among the spaces, named with its file.
    const name = autoTitle
      ? NEW_SPACE_TITLE
      : resource.kind === 'split'
        ? splitTitle(tab)
        : resource.kind === 'canvas' && !editable && tab.workspaceName
          ? `${tab.workspaceName} / ${tab.title}`
          : tab.title;
    // A page of this document is renamed or deleted, never just hidden: its
    // tab stays in the strip for as long as the page exists.
    const ownPage = editable && resource.kind === 'canvas' ? resource : null;
    const deletePage = ownPage
      ? () => {
          if (doc.getUserPages().length <= 1) return;
          pageActions.removePage(ownPage.pageId);
          actions.close([tab.id]);
        }
      : null;
    const splitMenu =
      resource.kind === 'split' && !isPanelSpace(resource)
        ? splitMenuItems(tab)
        : null;
    return (
      <ContextMenu key={tab.id}>
        <ContextMenu.Trigger
          className={`${EDITOR_TAB_SLOT_CLASS_NAME} h-full ${ownPage ? '' : 'editor-tab-slot--space'}`}
        >
          <PageTab
            id={tab.id}
            name={name}
            spaceViews={spaceViews}
            segments={splitSegments(tab)}
            shortcut={
              shortcutNumber !== undefined
                ? { number: shortcutNumber, showHint: showShortcuts }
                : undefined
            }
            active={active}
            copyDetached={
              resource.kind === 'canvas' && detached?.sourceId === tab.id
            }
            workSurfaceCandidate={active}
            draggable={resource.kind !== 'split' || (code && spaceEditable)}
            editing={editing === tab.id}
            workIndicator={
              ownPage && workingPageIds.has(ownPage.pageId) ? (
                <AgentWorkIndicator
                  className='agent-page-loader'
                  data-agent-page={ownPage.pageId}
                />
              ) : null
            }
            onActivate={() => activate(tab)}
            {...(deletePage
              ? {
                  menu: [
                    { label: 'Rename', onSelect: () => setEditing(tab.id) },
                    {
                      label: 'Delete page',
                      onSelect: deletePage,
                      disabled: doc.getUserPages().length <= 1,
                    },
                  ],
                }
              : { onClose: () => actions.close([tab.id]) })}
            onStartRename={() => {
              if (editable || spaceEditable) setEditing(tab.id);
            }}
            onRename={(name) => {
              if (editable && resource.kind === 'canvas')
                actions.rename(resource.pageId, name);
              else if (spaceEditable) actions.renameSpace(tab.id, name);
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
          {SPACES_ENABLED && resource.kind === 'canvas' ? (
            <ContextMenu.Item
              onSelect={() => editor?.openCanvasBeside(resource, tab.title)}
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
          {spaceEditable ? (
            <ContextMenu.Item onSelect={() => setEditing(tab.id)}>
              Rename
            </ContextMenu.Item>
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
              disabled={doc.getUserPages().length <= 1}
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
  const showSpaces = SPACES_ENABLED || spaces.length > 0;
  return (
    <div
      ref={stripRef}
      role='tablist'
      aria-label='Open views'
      {...REPLAY_PRIVATE}
      // The tab fill covers the static tray shadow at their join.
      className='editor-tab-strip pointer-events-auto relative h-full w-full min-w-0'
      style={{ zIndex: APP_SHELL_FOREGROUND_Z_INDEX + 1 }}
    >
      {/* Code mode docks into its preview and PiP even while Spaces are off. */}
      {SPACES_ENABLED || code ? (
        <SpaceDockPreview
          cards={dockCards}
          pipHit={pipHit}
          tab={detached}
          scale={cardScale}
          tabRef={tabRef}
        />
      ) : null}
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
            // A hosted file is read only until the server grants edit.
            disabled={!canEdit}
            onClick={() => void actions.createPage('main')}
          />
        </div>
        {/* Spaces are off: the lane stays for the strip layout, hidden unless
            another workspace's pages are open. */}
        <span
          role='separator'
          aria-orientation='vertical'
          hidden={!showSpaces}
          className={`editor-tab-divider mx-4 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
        />
        <div
          className='editor-tab-lane editor-tab-lane--spaces'
          hidden={!showSpaces}
        >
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
          <span hidden={!SPACES_ENABLED}>
            <AddTabButton label='Add new space' onClick={actions.openSpace} />
          </span>
        </div>
      </DragProvider>
    </div>
  );
}
