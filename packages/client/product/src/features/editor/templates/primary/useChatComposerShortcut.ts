import { useLayoutEffect, useRef } from 'react';
import { isInputOwnedEvent } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { isApplePlatform } from '@/shared/utils/keyboard';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import type { WorkSpaceValue } from './WorkSpaceContext';

/** Marks the chat column, whose own fields ⌘E may be pressed from. */
export const AGENTS_CHAT_ATTRIBUTE = 'data-agents-chat';

/**
 * ⌘E toggles the chat: closes it when it is open, otherwise opens the chat it
 * last showed — a new one when none was opened yet. Whenever the chat opens or
 * switches conversation, its prompt takes focus at once.
 *
 * Inside the chat's own prompt ⌘E still closes it; any other field (canvas
 * text editing, inputs elsewhere) keeps the key.
 */
export function useChatComposerShortcut({
  documentId,
  view,
  chatOpen,
  canCreateChat,
  toggleChat,
}: WorkSpaceValue) {
  const composer = useRef<AiPromptEditorHandle>(null);
  useKeyDown(
    (event) => {
      if (
        !event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.repeat ||
        event.isComposing ||
        event.key.toLowerCase() !== 'e'
      )
        return;
      const inChat =
        event.target instanceof Element &&
        event.target.closest(`[${AGENTS_CHAT_ATTRIBUTE}]`) !== null;
      if (isInputOwnedEvent(event) && !inChat) return;
      if (!chatOpen && view.kind === 'new-chat' && !canCreateChat) return;
      event.preventDefault();
      event.stopPropagation();
      toggleChat();
    },
    isApplePlatform,
    true,
  );

  // The prompt takes focus as the chat opens and as it changes conversation.
  const sessionKey = view.kind === 'chat' ? view.sessionId : 'new-chat';
  useLayoutEffect(() => {
    if (!chatOpen) return;
    if (composer.current) {
      composer.current.focus('end');
      return;
    }
    // The prompt mounts a frame later when its conversation is still loading.
    const frame = requestAnimationFrame(() => composer.current?.focus('end'));
    return () => cancelAnimationFrame(frame);
  }, [chatOpen, documentId, sessionKey]);

  return composer;
}
