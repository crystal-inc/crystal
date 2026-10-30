import { useProductCapability } from '@/features/product-access/useProductAccess';
import type { WorkspaceDoc } from '@repo/workspace';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanvasAutocomplete } from './runtime/useAutocomplete';
import { AutocompleteCaption } from './ui/AutocompleteCaption';

function CanvasAutocompleteSession({ doc }: { doc: WorkspaceDoc }) {
  const { state, caption } = useCanvasAutocomplete(doc);
  if (state.status !== 'ready' || !caption) return null;
  const suggestion = state.suggestion;
  if (!suggestion) return null;
  const count = new Set(
    suggestion.shape === 'insert'
      ? suggestion.completion.addedIds
      : suggestion.completion.changedIds,
  ).size;
  const summary = `${suggestion.shape === 'insert' ? 'Add' : 'Edit'} ${count} layer${count === 1 ? '' : 's'}`;
  return (
    <AutocompleteCaption
      left={caption.left}
      top={caption.top}
      summary={summary}
    />
  );
}

function CanvasAutocompleteForDocument() {
  const doc = useWorkspaceDoc();
  // Keyed per document instance so a document switch remounts the runtime.
  return (
    <CanvasAutocompleteSession key={`${doc.id}:${doc.instanceId}`} doc={doc} />
  );
}

/**
 * Mounted only while the preference is on: an idle runtime would still hold a live projection of
 * the whole document and the keyboard priority, and turning it off tears both down.
 */
export function CanvasAutocomplete() {
  const { autocomplete } = useCanvasPreferences();
  const available = useProductCapability('crystal-ai');
  return available && autocomplete === 'on' ? (
    <CanvasAutocompleteForDocument />
  ) : null;
}
