import { useMountEffect } from '@repo/shared/react';
import { usePanelController } from '@/shared/panel';
import {
  editorPanelPersistence,
  EDITOR_STORAGE_KEYS,
} from '../storage/editorStorage';

/** Design and Code share the Agents panel's size. */
export function useEditorAgentsPanel() {
  const panel = usePanelController({
    side: 'right',
    defaultSize: 420,
    minSize: 320,
    maxSize: 900,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.agentsPanelWidth,
    }),
  });
  const endResize = panel.actions.endResize;
  useMountEffect(() => () => endResize?.());
  return panel;
}
