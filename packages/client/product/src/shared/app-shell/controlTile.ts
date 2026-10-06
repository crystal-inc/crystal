/**
 * The app-shell control tile: the compact pill used for chrome controls that sit
 * on the work surface (the canvas trigger, the zoom/view button, the Themes
 * editor entry point).
 *
 * A tile is one shape plus one of two states. Keeping the three strings here
 * rather than at each call site is what makes a tile in one feature the same
 * object as a tile in another — the corner radius in particular has no design
 * token yet, so a copied class list is how they drift apart.
 *
 * Pair with `CONTROL_HEIGHT` from `./metrics` for the height.
 */

/** Shape shared by every control tile, in either state. */
export const CONTROL_TILE_CLASS =
  'flex items-center rounded-[12px] transition-[color,background-color,transform] active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:ring-offset-2';

/** Engaged tile — the surface it opens is showing, or the tile is a primary action. */
export const CONTROL_TILE_ACTIVE_CLASS =
  'bg-app-inverted text-app-inverted-foreground hover:bg-app-inverted';

/** Resting tile — raised off the work surface, awaiting a click. */
export const CONTROL_TILE_RESTING_CLASS =
  'bg-app-surface text-foreground-secondary hover:bg-app-surface [box-shadow:var(--app-surface-shadow)]';
