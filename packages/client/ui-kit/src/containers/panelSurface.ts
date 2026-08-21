import type { CSSProperties } from 'react';

/**
 * The surface a modal sits on: the same OPAQUE card the floating modules use,
 * not a frosted sheet and not a translucent one.
 *
 * A modal is READ, and usually typed into. Glass is for chrome that floats over
 * the canvas and wants the artwork to stay legible beneath it — a dialog wants
 * the opposite, its own content legible and the canvas out of the way. Blurring
 * what is behind a form only makes the form harder to read.
 *
 * Dropping the blur was not enough on its own: the fill stayed at 97%, so the
 * artwork still came through and a form over a busy drawing still read as
 * sitting on it. It is the floating card's own fill now — the same white the
 * Layers, Tasks and Tokens cards already show against the canvas — so a dialog
 * reads as one surface rather than a tinted pane.
 *
 * `Glass` itself is untouched and still dresses the popovers, pills and panels
 * that do float over the work.
 */
export const PANEL_SURFACE_STYLE: CSSProperties = {
  background: 'var(--floating-bg)',
  border: '0.5px solid var(--panel-border)',
  boxShadow: 'var(--panel-shadow)',
};
