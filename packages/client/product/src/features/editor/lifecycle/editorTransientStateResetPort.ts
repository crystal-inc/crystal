import { useMountEffect } from '@repo/shared/react';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';

interface EditorTransientStateResetActions {
  resetCanvasWork(): Promise<void>;
  resetAgentRun?(): void;
  resetWorkspace(): void;
  resetPanel(): void;
  resetToolbarTransientState(): void;
}

export interface EditorTransientStateResetPort {
  resetEditorTransientState(): Promise<void>;
  resetToolbarTransientState(): void;
}

const current = createPublishedCapability<EditorTransientStateResetPort>(
  'editor-transient-state-reset',
);

export function getCurrentEditorTransientStateResetPort(): EditorTransientStateResetPort | null {
  return current.read();
}

export function usePublishEditorTransientStateResetPort({
  resetCanvasWork,
  resetAgentRun,
  resetWorkspace,
  resetPanel,
  resetToolbarTransientState,
}: EditorTransientStateResetActions): void {
  useMountEffect(() =>
    current.publish({
      async resetEditorTransientState() {
        await resetCanvasWork();
        resetAgentRun?.();
        resetWorkspace();
        resetPanel();
      },
      resetToolbarTransientState,
    }),
  );
}
