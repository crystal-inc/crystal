import { Fragment, type ReactNode } from 'react';
import type { EditorScreenProps } from '@/composition';
import { PrimaryLayout } from './primary';

// A web link can land directly in a document. Keep the layout in the initial
// module graph so the browser fetches it alongside the shell, as before.
export const EditorLayoutProvider = Fragment;
export const requestEditor = undefined;
export function warmEditorAfterPaint() {
  // Already loaded.
}

export function PreparedEditor({
  workspaceId,
  conversationId,
}: EditorScreenProps & { pending: ReactNode }) {
  return (
    <PrimaryLayout workspaceId={workspaceId} conversationId={conversationId} />
  );
}
