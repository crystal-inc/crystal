/**
 * The one corner-radius scale, named by the ROLE a surface plays rather than by
 * its size — because the number a thing should carry follows from what it is,
 * and a scale indexed by size invites picking one by eye.
 *
 * The steps are Tailwind's own (`--radius-sm` … `--radius-2xl`), so a class and
 * a computed value can never describe two different corners. Anything laid out
 * in CSS says `rounded-sm` / `rounded-md` / `rounded-lg` / `rounded-xl` /
 * `rounded-2xl`; anything that has to hand a NUMBER to geometry — an SVG
 * contour, a canvas overlay, a background layer — reads it from here.
 *
 * The rule that makes a nested corner fall out rather than be chosen: a control
 * inside a surface carries the SURFACE's radius minus that surface's padding.
 * A 12 surface with 4 of padding holds an 8 control, which is exactly `surface`
 * and `nested` below. `GlassCard` has always done this — 16 outside, 4 of
 * inset, 12 inside — and it is the only reason its two corners read as
 * concentric rather than as merely both-rounded.
 */
export const RADIUS = {
  /** A mark, not a control: a swatch chip, a tiny preview, a legend key. */
  marker: 4,
  /** An input, a list row, a small button — the panel's working vocabulary. */
  control: 6,
  /** A control nested INSIDE a surface: a toolbar tool, a menu item. */
  nested: 8,
  /** A floating surface: toolbar, panel, dialog, menu, popover, work surface. */
  surface: 12,
  /** A card, and anything that reads as an object rather than as chrome. */
  card: 16,
} as const;

export type RadiusRole = keyof typeof RADIUS;
