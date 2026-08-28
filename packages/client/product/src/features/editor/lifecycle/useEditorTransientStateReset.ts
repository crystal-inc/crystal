import { useMountEffect } from '@repo/shared/react';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';

interface EditorTransientStateResetActions {
  resetDraft(): Promise<void>;
  resetAgentRun?(): void;
  resetWorkspace(): void;
  resetPanel(): void;
  resetToolbar(): void;
}

interface EditorTransientStateResetPort {
  reset(): Promise<void>;
  resetToolbar(): void;
}

const current = createPublishedCapability<EditorTransientStateResetPort>(
  'editor-transient-state-reset',
);

export async function resetCurrentEditorTransientState(): Promise<void> {
  const port = current.read();
  if (!port) {
    throw new Error('Editor transient-state reset requires a mounted editor');
  }
  await port.reset();
}

export function resetCurrentEditorToolbarTransientState(): void {
  const port = current.read();
  if (!port) {
    throw new Error('Editor transient-state reset requires a mounted editor');
  }
  port.resetToolbar();
}

export function useEditorTransientStateReset({
  resetDraft,
  resetAgentRun,
  resetWorkspace,
  resetPanel,
  resetToolbar,
}: EditorTransientStateResetActions): void {
  useMountEffect(() =>
    current.publish({
      async reset() {
        await resetDraft();
        resetAgentRun?.();
        resetWorkspace();
        resetPanel();
      },
      resetToolbar,
    }),
  );
}
