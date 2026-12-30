// What a page shows, in words: for people who read why a change was not made.

import { cssHex } from './color';
import type { Frame, PaintValue } from './frame';

const WORDS: Record<string, string> = {
  fill: 'the background',
  color: 'the text colour',
  radius: 'the corner radius',
  stroke: 'the border colour',
  strokeWidth: 'the border width',
  opacity: 'the opacity',
  fontSize: 'the text size',
  fontWeight: 'the text weight',
  fontFamily: 'the font',
  lineHeight: 'the line height',
  text: 'the text',
  x: 'the position',
  y: 'the position',
  w: 'the width',
  h: 'the height',
  gap: 'the gap',
  'padding.top': 'the top padding',
  'padding.right': 'the right padding',
  'padding.bottom': 'the bottom padding',
  'padding.left': 'the left padding',
  'css.width': 'the width',
  'css.height': 'the height',
  'css.min-width': 'the smallest width',
  'css.min-height': 'the smallest height',
  'css.max-width': 'the largest width',
  'css.max-height': 'the largest height',
  'css.flex-basis': 'the size',
  'css.row-gap': 'the gap',
  'css.column-gap': 'the gap',
  'css.padding-top': 'the top padding',
  'css.padding-right': 'the right padding',
  'css.padding-bottom': 'the bottom padding',
  'css.padding-left': 'the left padding',
  'css.margin-top': 'the space above',
  'css.margin-right': 'the space to the right',
  'css.margin-bottom': 'the space below',
  'css.margin-left': 'the space to the left',
  'css.top': 'the position',
  'css.right': 'the position',
  'css.bottom': 'the position',
  'css.left': 'the position',
  '@href': 'the link',
};

/** A property of a page as a person would say it. */
export const nameProp = (prop: string) =>
  WORDS[prop] ??
  (prop.startsWith('@') ? `the attribute ${prop.slice(1)}` : prop);

export const quoted = (text: string) =>
  `“${text.length > 40 ? `${text.slice(0, 39)}…` : text}”`;

/** A node as a person would point at it: by its text, or by the text in it. */
export function nameNode(frame: Frame, key: string, prop?: string): string {
  const own = frame.nodes.find((n) => n.key === key);
  const inside = frame.nodes.find((n) => n.text && n.key.startsWith(`${key}/`));
  if (own?.text)
    return !prop ||
      prop === 'text' ||
      prop === 'color' ||
      prop.startsWith('font') ||
      prop.startsWith('@')
      ? quoted(own.text)
      : `the box of ${quoted(own.text)}`;
  if (inside) return `the box around ${quoted(inside.text!)}`;
  return own ? `a box without text (${own.role})` : 'a box';
}

/** An observable of a frame (`frameKey|property`): “the height of the box of “Buy””. */
export function nameObservable(frame: Frame, obs: string): string {
  const at = obs.lastIndexOf('|');
  const prop = obs.slice(at + 1);
  return `${nameProp(prop)} of ${nameNode(frame, obs.slice(0, at), prop)}`;
}

export const nameValue = (v: PaintValue | undefined) =>
  v === undefined
    ? 'nothing'
    : typeof v === 'number'
      ? String(Math.round(v * 100) / 100)
      : (cssHex(v) ?? (/^-?[\d.]+px$/.test(v) ? v : quoted(v)));
