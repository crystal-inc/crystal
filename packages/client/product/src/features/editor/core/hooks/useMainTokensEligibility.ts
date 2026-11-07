import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { panelSpaceCanvases } from '../workspace/panelSpaceCanvases';

/** Presentation eligibility never changes the permanent Main document's token owner. */
export function useMainTokensEligibility() {
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const availableInSpace =
    !editor?.panelSpace ||
    panelSpaceCanvases(editor.panelSpace, doc.id, editor.getWorkspaceKey())
      .length > 0;
  return {
    availableInSpace,
    eligible:
      availableInSpace &&
      !(editor?.side && editor.layout.maximizedPaneId === 'side'),
    restore: editor?.restore,
  };
}
