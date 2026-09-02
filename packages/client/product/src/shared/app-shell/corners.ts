/**
 * The one corner every app-shell surface is drawn with.
 *
 * `controlTile.ts` already notes why this has to be shared: "the corner radius
 * in particular has no design token yet, so a copied class list is how they
 * drift apart". It did drift — one dashboard screen was carrying 6px cards,
 * 8px previews and 12px alerts at once, which reads as three unrelated shapes
 * rather than one surface family.
 *
 * Two spellings of the same number, because two consumers need it two ways: a
 * class for anything Tailwind draws (the utility has to be a literal, so it
 * cannot be interpolated from the constant), and the number for anything
 * measuring or drawing it directly.
 */
export const APP_CORNER_RADIUS = 12;

/** `APP_CORNER_RADIUS`, as the Tailwind utility. */
export const APP_CORNER_CLASS = 'rounded-[12px]';
