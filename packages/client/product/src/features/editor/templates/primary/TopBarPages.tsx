import { projectTabStrip } from '@/features/editor/core/editor-tabs/tabStripProjection';
import { useState } from 'react';
import { FileBlank } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { usePageActions, usePages } from '@/features/editor/core/hooks/usePage';
import { useEditorTabShortcuts } from '@/features/editor/core/hooks/useEditorTabShortcuts';
import { useEditorTabDrag } from '@/features/editor/core/hooks/useEditorTabDrag';
import { TAB_SLOT_CLASS_NAME } from '@/shared/app-shell/tabs/styles';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceEditable } from '@/features/editor/core/hooks/useWorkspaceEditable';
import type { EditorTab } from '@/features/editor/core/editor-tabs/editorTabs';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { requestDocumentPages } from '@/features/editor/core/editor-tabs/documentPagesRequest';
import { usePageHeader } from '@/features/editor/core/hooks/useEditorChrome';
import { useAgentCanvasRuns } from '@/features/agent/hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { PageTab } from '@/shared/app-shell/tabs/PageTab';
import { TabStrip } from '@/shared/app-shell/tabs/TabStrip';

export function TopBarPages() {
  const { tabs, activeTabId } = useEditorTabs();
  const actions = useEditorTabActions();
  const pageActions = usePageActions();
  const pageHeader = usePageHeader();
  const pageHeaderLabel = pageHeader.open ? 'Hide header' : 'Show header';
  const { pages: documentPages } = usePages();
  const doc = useWorkspaceDoc();
  const canEdit = useWorkspaceEditable(doc);
  const identity = useWorkspaceViewIdentity();
  const agentRuns = useAgentCanvasRuns(doc);
  const workingPageIds = new Set(agentRuns.flatMap((run) => run.pageIds));
  const { stripRef, detachedId, onDragStart, onDragEnd } = useEditorTabDrag();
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
        <ContextMenu.Trigger className={`${TAB_SLOT_CLASS_NAME} h-full`}>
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
              ...(active && pageHeader.toggle
                ? [{ label: pageHeaderLabel, onSelect: pageHeader.toggle }]
                : []),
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
          {active && pageHeader.toggle ? (
            <ContextMenu.Item onSelect={pageHeader.toggle}>
              {pageHeaderLabel}
            </ContextMenu.Item>
          ) : null}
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
    <TabStrip
      label='Open views'
      icon={FileBlank}
      stripRef={stripRef}
      drag={{ onDragStart, onDragEnd }}
      add={{
        label: 'New page',
        // A hosted file is read only until the server grants edit.
        disabled: !canEdit,
        onClick: () => void actions.createPage(),
      }}
    >
      {pages.map(renderTab)}
    </TabStrip>
  );
}
