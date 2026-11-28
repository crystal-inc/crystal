/**
 * The Tokens header's quiet controls — one look for every text and icon
 * button in it, so no single action outweighs the rest: 28px, secondary ink,
 * a soft fill under the pointer.
 */
const HEADER_BUTTON_BASE =
  'flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** A labelled header action, e.g. Add theme. */
export const HEADER_TEXT_BUTTON_CLASS = `${HEADER_BUTTON_BASE} gap-1.5 px-2 text-[13px] font-[450]`;

/** An icon-only header action, e.g. Manage, Import, Export. */
export const HEADER_ICON_BUTTON_CLASS = `${HEADER_BUTTON_BASE} w-7`;
