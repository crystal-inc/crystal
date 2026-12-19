/** Persistent, page-local marker for the first empty-canvas experience. */
export const PAGE_EMPTY_CANVAS_INTRO_PENDING = 'emptyCanvasIntroPending';

/** The page's own canvas background, a plain `{ color, pattern }` value. */
export const PAGE_CANVAS_BACKGROUND = 'canvasBackground';

/** Kept separate so a client replacing the whole background preserves it. */
export const PAGE_DARK_CANVAS_COLOR = 'darkCanvasColor';

/** What the page is for (`PageRole`); absent on an ordinary page. */
export const PAGE_ROLE = 'role';
