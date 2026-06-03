/**
 * AI composer row dimensions (px) — the SINGLE source of truth shared by the
 * toolbar (which animates the row's height) and `AiChatInput` (whose bottom
 * control band is exactly `AI_ROW_COLLAPSED_H` tall).
 *
 * Why shared: the send / plus controls live in a bottom-pinned band whose
 * height equals the collapsed row height, so flex-centering puts them in the
 * EXACT middle when collapsed AND keeps them the same distance above the
 * (animation-stable) bottom edge when expanded — no jump, and no magic offset.
 * That invariant only holds while the band height and the collapsed row height
 * are literally the same number, hence one constant for both files.
 */

/** Collapsed composer height — reads as a single toolbar pill. */
export const AI_ROW_COLLAPSED_H = 42;

/** Focused / expanded composer height. */
export const AI_ROW_EXPANDED_H = 100;
