import { useMountEffect } from '@repo/shared/react';
import { useAppShellWorkSpaceController } from '@/shared/app-shell';
import {
  editorPanelPersistence,
  EDITOR_STORAGE_KEYS,
} from '../storage/editorStorage';
import type { EditorMode } from '../code-mode/codeModePresentation';

/** Fixed owners keep deferred resize writes attached to the mode that produced them. */
export function useEditorWorkSpacePanels(
  mode: EditorMode,
  {
    openInitially = false,
    codeInitiallyOpen = true,
  }: { openInitially?: boolean; codeInitiallyOpen?: boolean } = {},
) {
  const design = useAppShellWorkSpaceController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.workSpaceCollapsed,
    }),
    openInitially,
  });
  const code = useAppShellWorkSpaceController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.codeWorkSpaceWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.codeWorkSpaceCollapsed,
    }),
    defaultSize: 560,
    defaultCollapsed: !codeInitiallyOpen,
  });
  const flushDesign = design.actions.endResize;
  const flushCode = code.actions.endResize;
  useMountEffect(() => () => {
    flushDesign?.();
    flushCode?.();
  });
  return {
    active: mode === 'code' ? code : design,
    reset() {
      design.actions.reset();
      code.actions.reset();
    },
  };
}
