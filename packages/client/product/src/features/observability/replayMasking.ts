/**
 * What a session replay may show. The interface reads as itself — its labels, icons and styles —
 * while what belongs to the user stays masked:
 *
 * - text inside an element marked `data-replay-private` (file, page and layer names, chat
 *   messages, the account), spread onto a region with `{...REPLAY_PRIVATE}`;
 * - every form field's value (`maskAllInputs`);
 * - every attribute that can carry text (`title`, `aria-label`, `placeholder`, `value`, `alt`,
 *   other `data-*`). Only the attributes that draw the interface pass, so its classes and
 *   styles still match their stylesheets in the replay.
 *
 * Canvas pixels are never recorded at all.
 */

export const REPLAY_PRIVATE_ATTRIBUTE = 'data-replay-private';

/** Marks a region whose text is the user's own. */
export const REPLAY_PRIVATE = { [REPLAY_PRIVATE_ATTRIBUTE]: '' } as const;

// Tooltips can repeat user text outside its original region because they render
// in a portal. Mask it just as we mask the native title attributes they replace.
export const REPLAY_MASK_TEXT_SELECTOR = [
  `[${REPLAY_PRIVATE_ATTRIBUTE}]`,
  `[${REPLAY_PRIVATE_ATTRIBUTE}] *`,
  '[role="tooltip"]',
  '[role="tooltip"] *',
  '[data-tooltip-description]',
].join(', ');

/** Attributes that only draw the interface. URLs among them are reduced by `sanitizeReplayProperties`. */
const DRAWING_ATTRIBUTES = new Set([
  'class',
  'style',
  'id',
  'role',
  'type',
  'dir',
  'lang',
  'hidden',
  'disabled',
  'tabindex',
  'rel',
  'href',
  'src',
  'media',
  'as',
  'crossorigin',
  // SVG icons
  'xmlns',
  'viewbox',
  'width',
  'height',
  'd',
  'fill',
  'fill-rule',
  'clip-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'opacity',
  'transform',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'points',
  'preserveaspectratio',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  // State the interface styles itself by
  'aria-hidden',
  'aria-expanded',
  'aria-pressed',
  'aria-selected',
  'aria-checked',
  'aria-disabled',
  'aria-current',
  'aria-orientation',
  'data-state',
  'data-side',
  'data-align',
  'data-orientation',
  'data-active',
  'data-selected',
  'data-disabled',
  'data-highlighted',
  REPLAY_PRIVATE_ATTRIBUTE,
]);

/** The value a replay records for one attribute: as is when it only draws, masked otherwise. */
export function replayAttributeValue(name: string, value: string): string {
  return DRAWING_ATTRIBUTES.has(name.toLowerCase())
    ? value
    : '*'.repeat(value.length);
}
