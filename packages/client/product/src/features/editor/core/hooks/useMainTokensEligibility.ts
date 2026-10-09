import { useEditorSpace } from '../workspace/EditorSpaceContext';
/** Presentation eligibility never changes the permanent Main document's token owner. */
export function useMainTokensEligibility() {
  const editor = useEditorSpace();
  return {
    eligible: !(editor?.side && editor.layout.maximizedPaneId === 'side'),
    restore: editor?.restore,
  };
}
