import { getCurrentEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';

function requireEditorTransientStateResetPort() {
  const port = getCurrentEditorTransientStateResetPort();
  if (!port) {
    throw new Error('E2E transient-state reset requires a mounted editor');
  }
  return port;
}

export async function resetE2EEditorTransientState(): Promise<void> {
  await requireEditorTransientStateResetPort().resetEditorTransientState();
}

export function resetE2EEditorToolbarTransientState(): void {
  requireEditorTransientStateResetPort().resetToolbarTransientState();
}
