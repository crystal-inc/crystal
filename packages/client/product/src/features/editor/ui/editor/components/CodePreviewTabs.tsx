import { DragProvider } from '@repo/ui-kit/list/drag';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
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
import {
  CODE_CANVAS_TAB,
  CODE_PROJECT_TAB,
  sameCodeTab,
} from '@/features/editor/core/code-mode/codeModePresentation';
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
  const designTabs = (dock?.designTabs ?? []).flatMap((id) => {
    const tab = tabs.find((item) => item.id === id);
    return isCodeDesignTab(tab) && tab.id !== canvasTab?.id ? [tab] : [];
  });
  const views = [
    {
      id: `${canvasPanelId}-${canvasTab?.id ?? 'base'}`,
      view: CODE_CANVAS_TAB,
      tab: undefined,
      label: canvasTab?.title ?? 'Canvas',
    },
    ...(project
      ? [
          {
            id: projectTabId,
            view: CODE_PROJECT_TAB,
            tab: project,
            label: undefined,
          },
        ]
      : []),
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
  const drag = useCodeModeTabDrag(
    new Map(views.map(({ id, view }) => [id, view])),
    actions.openInPip,
  );
  if (!editor?.presentation || !owner) return null;
  return (
    <DragProvider onDragStart={drag.onDragStart} onDragEnd={drag.onDragEnd}>
      {drag.preview ? (
        <SpaceDockPreview {...drag.preview} tabRef={drag.tabRef} />
      ) : null}
      <PaneTabs
        label='Code preview tabs'
        acceptsPageDrop
        tabs={views.map(({ id, view, tab, label }) => {
          const viewId = view.id;
          const closeProject = tab?.adapter.browser?.codeProject
            ? viewId === null
              ? editor.closeMainCodeProjectPreview
              : () => editor.closeCodeBrowser(viewId)
            : undefined;
          const closeCanvas =
            view.kind === 'design' && designTabs.length > 0
              ? () => actions.closeCanvasTab(view)
              : undefined;
          return {
            id,
            tab,
            label,
            sourceTabId:
              view.kind === 'design' ? (view.id ?? canvasTab?.id) : undefined,
            menu: {
              close: closeCanvas ?? closeProject,
              pip: {
                open: () => actions.openInPip(view),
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
