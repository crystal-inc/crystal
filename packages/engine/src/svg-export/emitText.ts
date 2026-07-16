import type { BaseNode } from '../nodes/types';
import { textFragmentToPmJson } from '../nodes/text/textDocFragment';
import { readPlainText } from '../nodes/text/plainText';
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT } from '../nodes/text/fontDefaults';
import { fmt } from './format';
import { escapeXmlAttr, escapeXmlText } from './escapeXml';
import type { PositionedTextLine } from './types';
import type { SerializeContext } from './context';

const FALLBACK_LINE_HEIGHT_MULTIPLIER = 1.2;

/**
 * Emit a text node's `<text>` body. With a `TextGeometryProvider`, each run
 * becomes an exactly-positioned `<tspan>`. Without one (the headless path), the
 * whole node degrades to a single unpositioned block carrying the first run's
 * style + a `text-unpositioned` lossy note.
 *
 * Requires the node to carry a `text` component (the caller guards this).
 */
export function emitTextBody(node: BaseNode, ctx: SerializeContext): string {
  const positioned = ctx.provider?.getPositionedText(node.id) ?? null;
  if (positioned) return emitPositioned(positioned, ctx);
  return emitFallback(node, ctx);
}

function emitPositioned(lines: readonly PositionedTextLine[], ctx: SerializeContext): string {
  const p = ctx.precision;
  const spans: string[] = [];
  for (const line of lines) {
    for (const run of line.runs) {
      if (!run.text) continue;
      const x = line.x + run.xOffset;
      const attrs = [
        `x="${fmt(x, p)}"`,
        `y="${fmt(line.baseline, p)}"`,
        `font-family="${escapeXmlAttr(run.fontFamily)}"`,
        `font-size="${fmt(run.fontSize, p)}"`,
        `font-weight="${run.fontWeight}"`,
      ];
      if (run.fontStyle === 'italic') attrs.push('font-style="italic"');
      attrs.push(`fill="${escapeXmlAttr(run.fill)}"`);
      if (run.textDecoration && run.textDecoration !== 'none') {
        attrs.push(`text-decoration="${escapeXmlAttr(run.textDecoration)}"`);
      }
      spans.push(`<tspan ${attrs.join(' ')}>${escapeXmlText(run.text)}</tspan>`);
    }
  }
  return `<text>${spans.join('')}</text>`;
}

interface RunStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fill: string;
}

function emitFallback(node: BaseNode, ctx: SerializeContext): string {
  ctx.addDegradation('text-unpositioned', `text node "${node.id}" emitted as a single unpositioned block`);
  const doc = node.components.text?.doc;
  const style = firstRunStyle(doc);
  const plain = readPlainText(doc);
  const p = ctx.precision;
  const lineHeight = style.fontSize * FALLBACK_LINE_HEIGHT_MULTIPLIER;
  const lines = plain.length > 0 ? plain.split('\n') : [''];
  const tspans = lines
    .map((ln, i) => {
      const pos = i === 0 ? `y="${fmt(style.fontSize, p)}"` : `dy="${fmt(lineHeight, p)}"`;
      return `<tspan x="0" ${pos}>${escapeXmlText(ln)}</tspan>`;
    })
    .join('');
  const attrs = [
    `font-family="${escapeXmlAttr(style.fontFamily)}"`,
    `font-size="${fmt(style.fontSize, p)}"`,
    `font-weight="${style.fontWeight}"`,
    `fill="${escapeXmlAttr(style.fill)}"`,
  ];
  return `<text ${attrs.join(' ')}>${tspans}</text>`;
}

/** Best-effort representative style from the doc's first text run's marks. */
function firstRunStyle(doc: unknown): RunStyle {
  const style: RunStyle = {
    fontFamily: DEFAULT_FONT_FAMILY,
    fontSize: 16,
    fontWeight: DEFAULT_FONT_WEIGHT,
    fill: '#000000',
  };
  try {
    // textFragmentToPmJson requires a real Y.XmlFragment; the try/catch guards
    // a missing / non-fragment doc so the headless serializer never throws.
    const json = textFragmentToPmJson(doc as Parameters<typeof textFragmentToPmJson>[0]);
    const leaf = findFirstTextLeaf(json);
    for (const mark of leafMarks(leaf)) {
      const value = markValue(mark);
      const type = markType(mark);
      if (type === 'fontFamily' && typeof value === 'string' && value.length > 0) style.fontFamily = value;
      else if (type === 'fontSize' && typeof value === 'number' && value > 0) style.fontSize = value;
      else if (type === 'fontWeight' && typeof value === 'number') style.fontWeight = value;
      else if (type === 'color' && typeof value === 'string' && value.length > 0) style.fill = value;
    }
  } catch {
    // fall through with defaults
  }
  return style;
}

// --- Defensive PM-JSON walkers (no `any`; narrow every node as a plain record) ---

function asRecord(node: unknown): Record<string, unknown> | null {
  return typeof node === 'object' && node !== null ? (node as Record<string, unknown>) : null;
}

function findFirstTextLeaf(node: unknown): Record<string, unknown> | null {
  const rec = asRecord(node);
  if (!rec) return null;
  if (typeof rec.text === 'string') return rec;
  const content = rec.content;
  if (Array.isArray(content)) {
    for (const child of content) {
      const found = findFirstTextLeaf(child);
      if (found) return found;
    }
  }
  return null;
}

function leafMarks(leaf: Record<string, unknown> | null): unknown[] {
  if (!leaf) return [];
  return Array.isArray(leaf.marks) ? leaf.marks : [];
}

function markType(mark: unknown): string | undefined {
  const rec = asRecord(mark);
  return rec && typeof rec.type === 'string' ? rec.type : undefined;
}

function markValue(mark: unknown): unknown {
  const attrs = asRecord(asRecord(mark)?.attrs);
  return attrs ? attrs.value : undefined;
}
