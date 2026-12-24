/**
 * The chat's two vertical lines. The composer stands as far from the column's
 * edges as the cards over the canvas do from theirs, and its text 12px further
 * in. The timeline keeps to that inner line on both sides: texts start on it,
 * and the reader's messages end on it, clear of the scrollbar.
 */
export const CHAT_BOX_INSET = 8;
export const CHAT_BOX_PADDING = 12;
export const CHAT_TEXT_INSET = CHAT_BOX_INSET + CHAT_BOX_PADDING;
/** The app's scrollbar takes this much of the timeline's right side (`::-webkit-scrollbar`). */
export const CHAT_SCROLLBAR_WIDTH = 8;
