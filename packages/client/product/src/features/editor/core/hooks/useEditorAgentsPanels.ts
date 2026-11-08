import { useMountEffect } from '@repo/shared/react';
import { usePanelController } from '@/shared/panel';
import {
  editorPanelPersistence,
  EDITOR_STORAGE_KEYS,
} from '../storage/editorStorage';
import type { EditorMode } from '../code-mode/codeModePresentation';

const CHAT_MIN_WIDTH = 320;
const CHAT_MAX_WIDTH = 900;

/** Widths are shared across documents, separately for Design and Code; presentation owns visibility. */
export function useEditorAgentsPanels(mode: EditorMode) {
  const design = usePanelController({
    side: 'right',
    defaultSize: 420,
    minSize: CHAT_MIN_WIDTH,
    maxSize: CHAT_MAX_WIDTH,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.agentsPanelWidth,
    }),
  });
  const code = usePanelController({
    side: 'right',
    defaultSize: 560,
    minSize: CHAT_MIN_WIDTH,
    maxSize: CHAT_MAX_WIDTH,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.codeWorkSpaceWidth,
    }),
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
