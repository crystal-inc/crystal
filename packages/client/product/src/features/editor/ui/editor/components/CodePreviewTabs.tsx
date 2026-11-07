import { Plus } from '@repo/ui-kit/icons';
import { useOptionalEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getClientHost } from '@/platform';
import { PaneTab, PaneTabs, paneTabActionClassName } from './PaneTabs';

export function CodePreviewTabs({
  panelId,
  projectTabId,
}: {
  panelId: string;
  projectTabId: string;
}) {
  const editor = useEditorSpace();
  const owner = useOptionalEditorTabsOwner();
  const doc = useWorkspaceDoc();
  if (!editor?.presentation || !owner) return null;
  const canOpenBrowser = !!getClientHost().browser;
  const project = editor.presentation.content;
  const add = () => {
    const content = owner.createBrowser('presentation', null, doc.id);
    if (content && !editor.openCodeBrowser(content)) content.close();
  };
  const select = (id: string | null) => {
    if (!editor.selectCodeBrowser(id)) return;
    const viewId = id ?? project?.adapter.descriptor.viewId;
    if (viewId) editor.focus(viewId, { awaitRegistration: true });
  };
  return (
    <PaneTabs
      label='Code preview tabs'
      actions={
        canOpenBrowser ? (
          <button
            type='button'
            aria-label='Add browser tab'
            title='Add browser tab'
            className={paneTabActionClassName}
            onClick={add}
          >
            <Plus size={15} aria-hidden='true' />
          </button>
        ) : null
      }
    >
      <PaneTab
        id={projectTabId}
        tab={project ?? undefined}
        label='Project'
        panelId={panelId}
        active={!editor.selectedCodeBrowser}
        onSelect={() => select(null)}
      />
      {editor.codeBrowserTabs.map((tab) => {
        const id = tab.adapter.descriptor.viewId;
        return (
          <PaneTab
            key={id}
            id={id}
            tab={tab}
            panelId={panelId}
            active={editor.selectedCodeBrowser === tab}
            onSelect={() => select(id)}
            onClose={() => editor.closeCodeBrowser(id)}
          />
        );
      })}
    </PaneTabs>
  );
}
