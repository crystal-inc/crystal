import type { CSSProperties } from 'react';

/**
 * The surface a modal sits on: the same plain panel the editor's own panels
 * use, not a frosted sheet.
 *
 * A modal is READ, and usually typed into. Glass is for chrome that floats over
 * the canvas and wants the artwork to stay legible beneath it — a dialog wants
 * the opposite, its own content legible and the canvas out of the way. Blurring
 * what is behind a form only makes the form harder to read.
 *
 * `Glass` itself is untouched and still dresses the popovers, pills and panels
 * that do float over the work.
 */
export const PANEL_SURFACE_STYLE: CSSProperties = {
  background: 'var(--panel-bg)',
  border: '0.5px solid var(--panel-border)',
  boxShadow: 'var(--panel-shadow)',
};
