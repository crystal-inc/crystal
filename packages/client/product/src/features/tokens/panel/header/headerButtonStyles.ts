/** Shared by the Tokens toolbar and actions in the list. */
const HEADER_BUTTON_BASE =
  'flex h-[30px] shrink-0 cursor-pointer items-center rounded-[6px] text-[var(--editor-list-text)] hover:bg-[var(--editor-list-hover)] hover:text-[var(--editor-list-emphasis)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground';

export const HEADER_TEXT_BUTTON_CLASS = `${HEADER_BUTTON_BASE} gap-2 px-2 text-[12px] leading-[18px] font-normal tracking-[-0.07px]`;
export const HEADER_ICON_BUTTON_CLASS = `${HEADER_BUTTON_BASE} w-[30px] justify-center aria-pressed:bg-[var(--editor-list-control)]`;
