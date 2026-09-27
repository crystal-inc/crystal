import type { WorkspaceDoc } from '@repo/workspace';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanvasAutocomplete } from './runtime/useAutocomplete';
import { AutocompleteCaption } from './ui/AutocompleteCaption';

function CanvasAutocompleteSession({ doc }: { doc: WorkspaceDoc }) {
  const { state, caption } = useCanvasAutocomplete(doc);
  if (state.status !== 'ready' || !caption) return null;
  return <AutocompleteCaption left={caption.left} top={caption.top} />;
}

function CanvasAutocompleteForDocument() {
  const doc = useWorkspaceDoc();
  // Keyed per document + client so a document switch remounts the runtime.
  return <CanvasAutocompleteSession key={`${doc.id}:${doc.ydoc.clientID}`} doc={doc} />;
}

/**
 * Mounted only while the preference is on: an idle runtime would still hold a live projection of
 * the whole document and the keyboard priority, and turning it off tears both down.
 */
export function CanvasAutocomplete() {
  const { autocomplete } = useCanvasPreferences();
  return autocomplete === 'on' ? <CanvasAutocompleteForDocument /> : null;
}
