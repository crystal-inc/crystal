import { useCallback, type ReactNode } from 'react';
import { registerChatInlineNode } from './chatInlineSelection';
import './ChatInlineNode.css';
import '../selection/chatSelectionSurface.css';

/** Shared atomic selection for inline chat content, independent of its resource type. */
export function ChatInlineNode({ children }: { children: ReactNode }) {
  const bind = useCallback(
    (element: HTMLSpanElement | null) =>
      element ? registerChatInlineNode(element) : undefined,
    [],
  );
  return (
    <span ref={bind} className='chat-inline-node'>
      {children}
    </span>
  );
}
