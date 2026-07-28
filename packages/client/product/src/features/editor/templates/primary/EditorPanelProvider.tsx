import type { ReactNode } from 'react';
import {
  Panel,
  usePanelController,
  type PanelControllerOptions,
} from '@/shared/panel';
import { editorStorage } from '@/features/editor/core/storage/editorStorage';

interface EditorPanelProviderProps extends Omit<
  PanelControllerOptions,
  'persistence'
> {
  widthKey?: string;
  collapsedKey?: string;
  children: ReactNode;
}

export function EditorPanelProvider({
  widthKey,
  collapsedKey,
  children,
  ...options
}: EditorPanelProviderProps) {
  const value = usePanelController({
    ...options,
    persistence: {
      storage: editorStorage,
      widthKey,
      collapsedKey,
    },
  });
  return <Panel.Provider {...value}>{children}</Panel.Provider>;
}
