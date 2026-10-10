import type { TextComponent } from '@repo/engine/nodes';

type TextAutoResize = TextComponent['autoResize'];
type Axis = 'horizontal' | 'vertical';

/**
 * Text "Hug" on a sizing axis IS text auto-resize on that axis — Figma's W/H
 * sizing dropdown and the Text resize modes are two views of one value:
 *
 * | W hugs | H hugs | auto-resize     |
 * | ------ | ------ | --------------- |
 * | yes    | yes    | `auto-both`     |
 * | yes    | no     | `auto-width`    |
 * | no     | yes    | `auto-height`   |
 * | no     | no     | `fixed`         |
 */
const HUGS: Record<TextAutoResize, Record<Axis, boolean>> = {
  'auto-both': { horizontal: true, vertical: true },
  'auto-width': { horizontal: true, vertical: false },
  'auto-height': { horizontal: false, vertical: true },
  fixed: { horizontal: false, vertical: false },
};

/** Whether a text with this resize mode hugs its content on `axis`. */
export function textHugsAxis(autoResize: TextAutoResize, axis: Axis): boolean {
  return HUGS[autoResize][axis];
}

/** The resize mode after setting `axis` to hug (or not), the other axis kept. */
export function textAutoResizeWithHug(
  autoResize: TextAutoResize,
  axis: Axis,
  hug: boolean,
): TextAutoResize {
  const next = { ...HUGS[autoResize], [axis]: hug };
  if (next.horizontal) return next.vertical ? 'auto-both' : 'auto-width';
  return next.vertical ? 'auto-height' : 'fixed';
}
