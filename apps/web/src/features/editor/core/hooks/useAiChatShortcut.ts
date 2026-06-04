import { useCallback } from 'react';
import { useKeyDown } from '@repo/shared/react';
import { useAiChatPanelStore } from '@/features/editor/core/stores/aiChatPanel';

/** Toggles the AI chat panel on ⌘J / Ctrl+J. Mount once at the editor root. */
export function useAiChatShortcut() {
  const toggle = useAiChatPanelStore((s) => s.toggle);

  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
          e.preventDefault();
          toggle();
        }
      },
      [toggle],
    ),
  );
}
