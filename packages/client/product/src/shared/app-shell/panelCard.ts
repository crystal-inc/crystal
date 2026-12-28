/**
 * A card over the canvas (Layers, Tokens, the selection's properties): the row
 * that heads it, and 8px under its last one. A closed card is that first row
 * alone. The space between its rows divides them; no lines do.
 */
export const PANEL_CARD_CLASS = 'flex flex-col has-[>:nth-child(2)]:pb-2';

/**
 * The row that heads such a card: one inset, one quiet ink. Closed, it is the
 * whole card (`PANEL_CARD_HEADING_HEIGHT`) with the name in its middle. Open, it
 * heads what is under it: 8px of the card above the name and 4px below, so the
 * name stands nearer to what it names than to the card's edge, and level with a
 * selected layer's name. It grows from one to the other as the card unfolds
 * (`PanelFold`'s `--panel-reveal`).
 */
export const PANEL_CARD_HEADER_CLASS =
  'flex h-[calc(28px+8px*var(--panel-reveal,1))] shrink-0 items-center gap-2 px-4 pt-[calc(2px+6px*var(--panel-reveal,1))] pb-[calc(2px+2px*var(--panel-reveal,1))] text-section-label font-medium text-app-menu';

/**
 * A row under that header: a 16px glyph, the name, and what the row is in at its far edge. Layers'
 * own row, for any card whose list should read as that one does. Rows stand 4px apart.
 */
export const PANEL_CARD_ROW_CLASS =
  'flex h-7 w-full items-center rounded-md pr-2 text-left text-section-label text-foreground transition-colors';
