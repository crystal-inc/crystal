/**
 * The chat's two vertical lines. Boxes (the reader's messages, the composer)
 * stand as far from the column's edges as the cards over the canvas do from
 * theirs; every text, in a box or not, starts and ends 12px further in.
 */
export const CHAT_BOX_INSET = 8;
export const CHAT_BOX_PADDING = 12;
export const CHAT_TEXT_INSET = CHAT_BOX_INSET + CHAT_BOX_PADDING;
/** The app's scrollbar takes this much of the timeline's right side (`::-webkit-scrollbar`). */
export const CHAT_SCROLLBAR_WIDTH = 8;
