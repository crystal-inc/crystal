// What one layer of a design says, read the same way wherever a design is read.

import { cssHex } from './color';

interface Item {
  paint?: { type?: string; color?: Record<'r' | 'g' | 'b' | 'a', number> };
  opacity?: number;
  visible?: boolean;
}

/** Of a list of fills, borders or effects, those that are seen. */
export const drawnItems = (items: unknown): Item[] =>
  Array.isArray(items)
    ? (items as Item[]).filter((f) => f.visible !== false && f.opacity !== 0)
    : [];

/** The border a layer has; undefined when none of it is drawn. */
export const drawnStroke = (stroke: unknown): unknown =>
  typeof stroke === 'string'
    ? stroke
    : drawnItems(stroke).length > 0
      ? drawnItems(stroke)
      : undefined;

/** A colour with some of it let through. */
function withOpacity(hex: string, opacity: number): string {
  const full = cssHex(hex);
  if (!full || opacity >= 1) return hex;
  const alpha = full.length === 9 ? parseInt(full.slice(7), 16) : 255;
  return (
    full.slice(0, 7) +
    Math.round(alpha * opacity)
      .toString(16)
      .padStart(2, '0')
  );
}

/**
 * The one colour a layer is filled with; undefined for no fill, a gradient, an
 * image or several. `token`: the colour of the token its fill is bound to.
 */
export function fillOf(fill: unknown, token?: string): string | undefined {
  if (token !== undefined)
    return fill === undefined || fillOf(fill) !== undefined
      ? withOpacity(token, drawnItems(fill)[0]?.opacity ?? 1)
      : undefined;
  if (typeof fill === 'string') return fill.toLowerCase();
  const [only, ...more] = drawnItems(fill);
  const c = only?.paint?.type === 'solid' ? only.paint.color : undefined;
  if (!c || more.length > 0) return undefined;
  const h = (v: number) =>
    Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  const hex = `#${h(c.r)}${h(c.g)}${h(c.b)}${c.a < 1 ? h(c.a) : ''}`;
  return withOpacity(hex, only!.opacity ?? 1);
}

/** What a layer is filled with, for people. */
export function fillKind(fill: unknown): string {
  if (typeof fill === 'string') return 'a colour';
  const [only, ...more] = drawnItems(fill);
  if (!only) return 'nothing';
  if (more.length > 0) return 'several fills';
  const type = only.paint?.type ?? '';
  return type === 'solid'
    ? 'a colour'
    : type === 'image'
      ? 'an image'
      : type === 'program'
        ? 'a program'
        : 'a gradient';
}

interface TextJson {
  type?: string;
  text?: string;
  marks?: Array<{ type: string; attrs?: { value?: unknown } }>;
  content?: TextJson[];
}

export interface LayerText {
  /** its paragraphs, one per line */
  text: string;
  /** one for the whole text; undefined when parts of it differ */
  size?: number;
  weight?: number;
  family?: string;
  /** what differs between parts of it */
  mixed: Array<'size' | 'weight' | 'font' | 'colour'>;
}

/** The text of a layer, and how all of it is set. */
export function textOf(doc: unknown): LayerText {
  const paragraphs: string[] = [];
  const runs: Array<Map<string, unknown>> = [];
  const walk = (n: TextJson) => {
    if (n.type === 'paragraph') paragraphs.push('');
    if (n.type === 'text' && n.text) {
      paragraphs.push((paragraphs.pop() ?? '') + n.text);
      runs.push(new Map(n.marks?.map((m) => [m.type, m.attrs?.value])));
    }
    n.content?.forEach(walk);
  };
  walk((doc ?? {}) as TextJson);
  const one = (mark: string): { value?: unknown; differs: boolean } => {
    const said = runs.map((r) => JSON.stringify(r.get(mark) ?? null));
    const differs = new Set(said).size > 1;
    return { differs, ...(differs ? {} : { value: runs[0]?.get(mark) }) };
  };
  const [size, weight, family, colour] = [
    one('fontSize'),
    one('fontWeight'),
    one('fontFamily'),
    one('fills'),
  ];
  const out: LayerText = {
    text: paragraphs.join('\n'),
    mixed: (
      [
        ['size', size],
        ['weight', weight],
        ['font', family],
        ['colour', colour],
      ] as const
    ).flatMap(([name, m]) => (m.differs ? [name] : [])),
  };
  if (typeof size.value === 'number') out.size = size.value;
  if (typeof weight.value === 'number') out.weight = weight.value;
  else if (!weight.differs) out.weight = 400;
  if (typeof family.value === 'string') out.family = family.value;
  return out;
}
