import type { ReactNode } from 'react';

/**
 * Flex-1 main content area holding the side panels and the shell chrome.
 *
 * The canvas is not in here — it is a full-window layer beneath the whole shell,
 * so this is a transparent scaffold over it and must be `pointer-events-none`, or
 * its box swallows every click aimed at the canvas between the panels. Chrome
 * that takes input opts back in with `pointer-events-auto`.
 */
export function EditorContent({ children }: { children: ReactNode }) {
  return (
    <div className='flex min-h-0 flex-1 pointer-events-none'>{children}</div>
  );
}
