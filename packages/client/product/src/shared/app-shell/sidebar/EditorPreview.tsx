import type { ReactNode } from 'react';

/** Sidebar row ends 6px before the edge. Leave another 18px over the canvas. */
export const EDITOR_PREVIEW_GAP = 24;
export const EDITOR_PREVIEW_CLASS =
  'z-50 w-[320px] max-w-[calc(100vw-16px)] rounded-[12px] bg-app-surface p-1.5 text-[12px] leading-[18px] tracking-[-0.07px] text-[var(--editor-list-text)] [box-shadow:var(--app-split-pane-shadow)] [scrollbar-width:none]';

export const PREVIEW_ACTION_CLASS =
  'flex h-[30px] w-full cursor-pointer items-center justify-center rounded-[6px] bg-[var(--editor-list-emphasis)] text-[12px] font-medium text-app-surface hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40';

export function EditorPreviewStage({ children }: { children: ReactNode }) {
  return (
    <div
      aria-hidden='true'
      className='flex h-[180px] max-h-[35vh] items-center justify-center overflow-hidden rounded-[6px] bg-[var(--editor-preview-bg)] p-4 [box-shadow:var(--app-split-pane-shadow)]'
    >
      {children}
    </div>
  );
}
