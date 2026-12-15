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
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceEditable } from '@/features/editor/core/hooks/useWorkspaceEditable';
import type { EditorTab } from '@/features/editor/core/editor-tabs/editorTabs';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { requestDocumentPages } from '@/features/editor/core/editor-tabs/documentPagesRequest';
import { useAgentCanvasRuns } from '@/features/agent/hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { AddTabButton } from './page-tabs/AddTabButton';
import { PageTab } from './page-tabs/PageTab';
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
  const doc = useWorkspaceDoc();
  const canEdit = useWorkspaceEditable(doc);
  const identity = useWorkspaceViewIdentity();
  const agentRuns = useAgentCanvasRuns(doc);
  const workingPageIds = new Set(agentRuns.flatMap((run) => run.pageIds));
  const { stripRef, detachedId, onDragStart, onDragEnd } = useEditorTabDrag();
  useMountEffect(() => {
    if (stripRef.current) return connectEditorTabStrip(stripRef.current);
  });
  const [editing, setEditing] = useState<string | null>(null);
  const { pages, shortcutNumbers } = projectTabStrip(
    tabs,
    identity.key,
    documentPages.map((page) => page.id),
  );
  const showShortcuts = useEditorTabShortcuts((number) => {
    const tab = pages[number - 1];
    if (!tab) return false;
    actions.activate(tab);
    return true;
  });
  // A page of this document is renamed or deleted, never just hidden: its
  // tab stays in the strip for as long as the page exists.
  const renderTab = (tab: EditorTab) => {
    const { pageId } = tab.resource;
    const active = tab.id === activeTabId;
    const shortcutNumber = shortcutNumbers.get(tab.id);
    const lastPage = doc.getUserPages().length <= 1;
    const deletePage = () => {
      if (doc.getUserPages().length <= 1) return;
      pageActions.removePage(pageId);
      actions.close([tab.id]);
    };
    return (
      <ContextMenu key={tab.id}>
        <ContextMenu.Trigger className={`${EDITOR_TAB_SLOT_CLASS_NAME} h-full`}>
          <PageTab
            id={tab.id}
            name={tab.title}
            shortcut={
              shortcutNumber !== undefined
                ? { number: shortcutNumber, showHint: showShortcuts }
                : undefined
            }
            active={active}
            copyDetached={detachedId === tab.id}
            workSurfaceCandidate={active}
            draggable
            editing={editing === tab.id}
            workIndicator={
              workingPageIds.has(pageId) ? (
                <AgentWorkIndicator
                  className='agent-page-loader'
                  data-agent-page={pageId}
                />
              ) : null
            }
            onActivate={() => actions.activate(tab)}
            menu={[
              { label: 'Rename', onSelect: () => setEditing(tab.id) },
              {
                label: 'Delete page',
                onSelect: deletePage,
                disabled: lastPage,
              },
            ]}
            onStartRename={() => setEditing(tab.id)}
            onRename={(name) => actions.rename(pageId, name)}
            onEditComplete={() => setEditing(null)}
          />
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={requestDocumentPages}>
            Manage pages…
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => setEditing(tab.id)}>
            Rename
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => void actions.duplicate(pageId)}>
            Duplicate
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item onSelect={deletePage} disabled={lastPage}>
            Delete page
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    );
  };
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
            onClick={() => void actions.createPage()}
          />
        </div>
      </DragProvider>
    </div>
  );
}
