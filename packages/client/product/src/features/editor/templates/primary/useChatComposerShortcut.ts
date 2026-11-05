import { useLayoutEffect, useRef } from 'react';
import { isInputOwnedEvent } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { isApplePlatform } from '@/shared/utils/keyboard';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import type { WorkSpaceValue } from './WorkSpaceContext';

export function useChatComposerShortcut(
  { documentId, view, open, canCreateChat, newChat }: WorkSpaceValue,
  togglePanel: () => void,
) {
  const composer = useRef<AiPromptEditorHandle>(null);
  const pendingDocument = useRef<string | null>(null);
  useKeyDown(
    (event) => {
      if (
        !event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.repeat ||
        event.isComposing ||
        event.key.toLowerCase() !== 'e' ||
        isInputOwnedEvent(event) ||
        (view.kind === 'tokens' && !canCreateChat)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (open && composer.current) {
        composer.current.focus();
        return;
      }
      pendingDocument.current = documentId;
      if (view.kind === 'tokens') newChat();
      else if (!open) togglePanel();
    },
    isApplePlatform,
    true,
  );

  useLayoutEffect(() => {
    if (pendingDocument.current !== documentId) {
      pendingDocument.current = null;
      return;
    }
    if (!open || !composer.current) return;
    pendingDocument.current = null;
    composer.current.focus('end');
  }, [documentId, open, view]);

  return composer;
}
