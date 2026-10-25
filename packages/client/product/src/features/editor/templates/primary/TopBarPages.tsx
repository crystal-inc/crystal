import { projectTabStrip } from '@/features/editor/core/editor-tabs/tabStripProjection';
import { useState } from 'react';
import './page-tabs/pageTabs.css';
import { Plus, Globe, Pen } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useEditorTabShortcuts } from '@/features/editor/core/hooks/useEditorTabShortcuts';
import { useEditorTabDrag } from '@/features/editor/core/hooks/useEditorTabDrag';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  type EditorTab,
} from '@/features/editor/core/editor-tabs/editorTabs';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import {
  requestDocumentPages,
  requestTabPalette,
} from '@/features/editor/core/editor-tabs/tabPalette';
import { PageAgentWorkIndicator } from '@/features/agent/ui/PageAgentWorkIndicator';
import { PageTab } from './page-tabs/PageTab';
import { SideViewCount } from './side-views/SideViewCount';
import { SplitDropPreview } from './page-tabs/SplitDropPreview';
import { WorkspaceTabGroup } from './page-tabs/WorkspaceTabGroup';
import { TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME } from './topBarStyles';
import {
  PAGE_TAB_WIDTH_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
} from './page-tabs/styles';

const TAB_STRIP_MASK =
  'linear-gradient(to right, transparent, #000 var(--tab-strip-fade-left, 0px), #000 calc(100% - var(--tab-strip-fade-right, 0px)), transparent)';

export function TopBarPages() {
  const { tabs, activeTabId } = useEditorTabs();
  const actions = useEditorTabActions();
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const identity = useWorkspaceViewIdentity();
  const { stripRef, zone, onDragStart, onDragEnd, consumedByDrag } =
    useEditorTabDrag();
  const [editing, setEditing] = useState<string | null>(null);
  const { sections, orderedTabs, shortcutNumbers } = projectTabStrip(tabs);
  const showShortcuts = useEditorTabShortcuts((number) => {
    const tab = orderedTabs[number - 1];
    if (!tab) return false;
    actions.activate(tab);
    return true;
  });
  const renderTab = (tab: EditorTab) => {
    const resource = tab.resource;
    const active = tab.id === activeTabId;
    const shortcutNumber = shortcutNumbers.get(tab.id);
    const pane = editor?.getPaneForAnchor(editorTabAnchor(tab));
    const count =
      pane?.tabs.filter(
        (content) => content.adapter.descriptor.resource.kind !== 'tools',
      ).length ?? 0;
    const sideKind = pane?.tabs.find(
      (content) => content.adapter.descriptor.viewId === pane.activeViewId,
    )?.adapter.descriptor.resource.kind;
    const editable =
      resource.kind === 'canvas' &&
      editorTabWorkspaceKey(resource) === identity.key;
    const icon =
      count > 1 ? (
        <SideViewCount count={count} />
      ) : count === 1 ? (
        sideKind === 'browser' ? (
          <Globe size={14} strokeWidth={1.75} />
        ) : (
          <Pen size={14} strokeWidth={1.75} />
        )
      ) : null;
    return (
      <ContextMenu key={tab.id}>
        <ContextMenu.Trigger
          className={`${active ? 'h-[32px] self-end' : 'h-full'} ${PAGE_TAB_WIDTH_CLASS_NAME}`}
        >
          <PageTab
            id={tab.id}
            name={tab.title}
            shortcut={
              shortcutNumber !== undefined
                ? { number: shortcutNumber, showHint: showShortcuts }
                : undefined
            }
            active={active}
            workSurfaceCandidate={active}
            editing={editing === tab.id}
            workIndicator={
              <>
                {icon ? (
                  <span className='tab-resource-icon text-[var(--page-tab-resource-icon)] in-[.page-tab-work-indicator:has(.agent-page-loader)]:hidden'>
                    {icon}
                  </span>
                ) : null}
                {editable && resource.kind === 'canvas' ? (
                  <PageAgentWorkIndicator
                    document={doc}
                    pageId={resource.pageId}
                  />
                ) : null}
              </>
            }
            onActivate={() => {
              if (!consumedByDrag()) actions.activate(tab);
            }}
            onClose={() => actions.close([tab.id])}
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
          {editable ? (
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
              Open beside main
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
          <ContextMenu.Item onSelect={() => actions.close([tab.id])}>
            Close tab
          </ContextMenu.Item>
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
          {sections.map((section) =>
            section.name ? (
              <WorkspaceTabGroup
                key={section.key}
                name={section.name}
                workspaceId={section.key}
                onClose={() => actions.close(section.tabs.map((tab) => tab.id))}
              >
                {section.tabs.map(renderTab)}
              </WorkspaceTabGroup>
            ) : (
              section.tabs.map(renderTab)
            ),
          )}
        </DragProvider>
      </div>
      <button
        type='button'
        aria-label='New tab'
        title='New tab (⌘T)'
        onClick={() => requestTabPalette()}
        className={`${TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME} ${PAGE_STRIP_FOCUS_RING_CLASS_NAME}`}
      >
        <Plus size={24} aria-hidden='true' />
      </button>
    </div>
  );
}
