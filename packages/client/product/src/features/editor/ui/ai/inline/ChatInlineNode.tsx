import { useCallback, type ReactNode } from 'react';
import {
  registerChatClipboardNode,
  type ChatClipboardNode,
} from '../clipboard/chatClipboardNodes';
import { registerChatInlineNode } from './chatInlineSelection';
import './ChatInlineNode.css';
import '../selection/chatSelectionSurface.css';

/** Shared atomic selection for inline chat content, independent of its resource type. */
export function ChatInlineNode({
  children,
  clipboard,
}: {
  children: ReactNode;
  clipboard?: ChatClipboardNode;
}) {
  const bind = useCallback(
    (element: HTMLSpanElement | null) => {
      if (!element) return;
      const stopSelection = registerChatInlineNode(element);
      const stopClipboard =
        clipboard && registerChatClipboardNode(element, clipboard);
      return () => {
        stopClipboard?.();
        stopSelection();
      };
    },
    [clipboard],
  );
  return (
    <span ref={bind} className='chat-inline-node'>
      {children}
    </span>
  );
}
