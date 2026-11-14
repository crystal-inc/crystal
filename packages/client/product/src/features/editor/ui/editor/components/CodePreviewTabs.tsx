import { DragProvider } from '@repo/ui-kit/list/drag';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { NEW_TAB_TITLE } from '@/features/editor/core/editor-space/toolsContent';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  useCodeModeDockLayout,
  useCodeModeOwner,
} from '@/features/editor/core/code-mode/CodeModeContext';
import {
  isCodeDesignTab,
  resolveCodeCanvasTab,
  useCodeModeDockActions,
} from '@/features/editor/core/code-mode/useCodeModeDockActions';
import { useCodeModeTabDrag } from '@/features/editor/core/code-mode/useCodeModeTabDrag';
import { sameCodeTab } from '@/features/editor/core/code-mode/codeModePresentation';
import { PaneTabs } from './PaneTabs';
import { SpaceDockPreview } from './SpaceDockPreview';

export function CodePreviewTabs({
  panelId,
  alternatePanelId,
  canvasPanelId,
  projectTabId,
}: {
  panelId: string;
  alternatePanelId: string;
  canvasPanelId: string;
  projectTabId: string;
}) {
  const editor = useEditorSpace();
  const { tabs, activeTabId } = useEditorTabs();
  const owner = useCodeModeOwner();
  const dock = useCodeModeDockLayout();
  const main = owner?.getMainView() ?? null;
  const actions = useCodeModeDockActions();
  const canvasTab = resolveCodeCanvasTab(
    tabs,
    activeTabId,
    dock?.canvasSourceId ?? null,
  );
  const project = editor?.presentation?.content;
  const detached = dock?.detached ?? null;
  const designTabs = (dock?.designTabs ?? []).flatMap((id) => {
    const tab = tabs.find((item) => item.id === id);
    return isCodeDesignTab(tab) && tab.id !== canvasTab?.id ? [tab] : [];
  });
  const views = [
    {
      id: projectTabId,
      view: { kind: 'browser', id: null } as const,
      tab: project ?? undefined,
      label: NEW_TAB_TITLE,
    },
    {
      id: `${canvasPanelId}-${canvasTab?.id ?? 'base'}`,
      view: { kind: 'design', id: null } as const,
      tab: undefined,
      label: canvasTab?.title ?? 'Canvas',
    },
    ...(editor?.codeBrowserTabs ?? []).map((tab) => ({
      id: tab.adapter.descriptor.viewId,
      view: { kind: 'browser', id: tab.adapter.descriptor.viewId } as const,
      tab,
      label: undefined,
    })),
    ...designTabs.map((tab) => ({
      id: `${canvasPanelId}-${tab.id}`,
      view: { kind: 'design', id: tab.id } as const,
      tab: undefined,
      label: tab.title,
    })),
  ];
  const projectPreviewCount = views.filter(
    ({ tab }) => tab?.adapter.browser?.codeProject,
  ).length;
  const visible = views.filter(({ view }) => !sameCodeTab(view, detached));
  const drag = useCodeModeTabDrag(
    new Map(visible.map(({ id, view }) => [id, view])),
    actions.drop,
  );
  if (!editor?.presentation || !owner) return null;
  return (
    <DragProvider onDragStart={drag.onDragStart} onDragEnd={drag.onDragEnd}>
      {drag.preview ? (
        <SpaceDockPreview {...drag.preview} tabRef={drag.tabRef} />
      ) : null}
      <PaneTabs
        label='Code preview tabs'
        tabs={visible.map(({ id, view, tab, label }) => {
          const viewId = view.id;
          const canDock = view.kind === 'design' || !!tab;
          const canCloseProject =
            viewId !== null &&
            !!tab?.adapter.browser?.codeProject &&
            projectPreviewCount > 1;
          const closeProject = canCloseProject
            ? () => editor.closeCodeBrowser(viewId)
            : undefined;
          const closeCanvas =
            view.kind === 'design' && designTabs.length > 0
              ? () => actions.closeCanvasTab(view)
              : undefined;
          return {
            id,
            tab,
            label,
            draggable: canDock,
            menu: {
              close: closeCanvas ?? closeProject,
              split: canDock
                ? {
                    left: () => actions.openInSplit(view, 'left'),
                    right: () => actions.openInSplit(view, 'right'),
                  }
                : {},
              pip: {
                open: canDock ? () => actions.openInPip(view) : undefined,
              },
            },
            panelId: sameCodeTab(view, owner.getScreenView('app'))
              ? panelId
              : view.kind === 'browser'
                ? alternatePanelId
                : canvasPanelId,
            active: sameCodeTab(view, main),
            onSelect: () => actions.select(view),
          };
        })}
      />
    </DragProvider>
  );
}
