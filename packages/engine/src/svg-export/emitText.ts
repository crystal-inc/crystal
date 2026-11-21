import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import {
  textFragmentToPmJson,
  type TextDocJson,
} from '../nodes/text/textDocFragment';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
} from '../nodes/text/fontDefaults';
import { strokeScalarWidth, type Fill } from '@repo/paint';
import { resolveTextRunFills } from '../nodes/text/textFills';
import { fmt } from './format';
import { escapeXmlAttr, escapeXmlText } from './escapeXml';
import { fillToAttrs, strokeToAttrs } from './emitPaint';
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
  const strokeAttrs = textStrokeAttrs(node, ctx);
  const positioned =
    ctx.provider?.getPositionedText(node.id, ctx.textOccurrence) ?? null;
  if (positioned) return emitPositioned(positioned, ctx, strokeAttrs);
  return emitFallback(node, ctx, strokeAttrs);
}

function textStrokeAttrs(node: BaseNode, ctx: SerializeContext): string | null {
  if (!hasComponent(node, 'strokes')) return null;
  // Match the canvas text model: one effective stroke, selected from the fully
  // materialized occurrence. SVG paint resolution then preserves supported
  // vector paint and records existing alignment/blend degradations truthfully.
  const stroke = node.components.strokes.strokes.find(
    (candidate) => candidate.visible && strokeScalarWidth(candidate.weight) > 0,
  );
  return stroke === undefined ? null : strokeToAttrs(stroke, ctx);
}

function textOpenTag(strokeAttrs: string | null): string {
  return strokeAttrs === null ? '<text>' : `<text ${strokeAttrs}>`;
}

function emitPositioned(
  lines: readonly PositionedTextLine[],
  ctx: SerializeContext,
  strokeAttrs: string | null,
): string {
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

      if (run.textDecoration && run.textDecoration !== 'none') {
        attrs.push(`text-decoration="${escapeXmlAttr(run.textDecoration)}"`);
      }
      const paints = run.fills
        .map((fill) => fillToAttrs(fill, ctx))
        .filter((paint) => paint !== null);
      const layers = paints.length ? paints : ['fill="none"'];
      layers.forEach((paint, index) => {
        // Each run has one outline, regardless of its number of Fill layers.
        const stroke =
          strokeAttrs !== null && index < layers.length - 1
            ? ' stroke="none"'
            : '';
        spans.push(
          `<tspan ${attrs.join(' ')} ${paint}${stroke}>${escapeXmlText(run.text)}</tspan>`,
        );
      });
    }
  }
  return `${textOpenTag(strokeAttrs)}${spans.join('')}</text>`;
}

interface RunStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  fills: readonly Fill[];
  textDecoration: string;
}

interface FallbackRun {
  text: string;
  style: RunStyle;
}

/**
 * Headless text fallback — no `TextGeometryProvider`, so runs can't be exactly
 * positioned. We still preserve everything that survives WITHOUT font metrics:
 * paragraph structure (one line per block) AND per-run marks (weight / style /
 * colour / decoration), so a mixed-run styled text node round-trips through
 * import→export→import instead of collapsing to the first run's style. The
 * dropped positioning is the ONE `text-unpositioned` degradation (never-silent).
 */
function emitFallback(
  node: BaseNode,
  ctx: SerializeContext,
  strokeAttrs: string | null,
): string {
  ctx.addDegradation(
    'text-unpositioned',
    `text node "${node.id}" emitted as a single unpositioned block`,
  );
  const paragraphs = extractParagraphs(
    node.components.text?.doc,
    node.components.fills?.fills ?? [],
    ctx.textDocuments?.get(node),
  );
  const p = ctx.precision;
  const firstSize = firstFontSize(paragraphs);
  const lineHeight = firstSize * FALLBACK_LINE_HEIGHT_MULTIPLIER;

  const layerCount = Math.max(
    1,
    ...paragraphs.flatMap((runs) => runs.map((run) => run.style.fills.length)),
  );
  const layers = Array.from({ length: layerCount }, () => [] as string[]);
  paragraphs.forEach((runs, lineIdx) => {
    const lineRuns =
      runs.length > 0 ? runs : [{ text: '', style: defaultRunStyle() }];
    lineRuns.forEach((run, runIdx) => {
      const attrs: string[] = [];
      // Only the FIRST run of a line carries a break position; later runs flow
      // inline after it (no x/y), so the whole line reads as one styled span row.
      if (runIdx === 0) {
        attrs.push('x="0"');
        attrs.push(
          lineIdx === 0
            ? `y="${fmt(run.style.fontSize, p)}"`
            : `dy="${fmt(lineHeight, p)}"`,
        );
      }
      attrs.push(`font-family="${escapeXmlAttr(run.style.fontFamily)}"`);
      attrs.push(`font-size="${fmt(run.style.fontSize, p)}"`);
      attrs.push(`font-weight="${run.style.fontWeight}"`);
      if (run.style.fontStyle === 'italic') attrs.push('font-style="italic"');

      if (run.style.textDecoration && run.style.textDecoration !== 'none') {
        attrs.push(
          `text-decoration="${escapeXmlAttr(run.style.textDecoration)}"`,
        );
      }
      const paints = run.style.fills.map((fill) => fillToAttrs(fill, ctx));
      layers.forEach((spans, index) => {
        spans.push(
          `<tspan ${attrs.join(' ')} ${paints[index] ?? 'fill="none"'}>${escapeXmlText(run.text)}</tspan>`,
        );
      });
    });
  });
  return layers
    .map(
      (spans, index) =>
        `${textOpenTag(index === layers.length - 1 ? strokeAttrs : null)}${spans.join('')}</text>`,
    )
    .join('');
}

function defaultRunStyle(): RunStyle {
  return {
    fontFamily: DEFAULT_FONT_FAMILY,
    fontSize: 16,
    fontWeight: DEFAULT_FONT_WEIGHT,
    fontStyle: 'normal',
    fills: [],
    textDecoration: 'none',
  };
}

/** Font size of the first run, used only for the fallback line advance. */
function firstFontSize(paragraphs: readonly FallbackRun[][]): number {
  for (const runs of paragraphs) {
    if (runs.length > 0) return runs[0]!.style.fontSize;
  }
  return 16;
}

/**
 * Best-effort per-paragraph, per-run styling from the doc's PM JSON. Each
 * top-level block becomes one line; every text leaf inside it (recursively —
 * so list items flatten in, preserving their text) becomes a run carrying its
 * own resolved marks. Guarded: a missing / non-fragment / malformed doc yields
 * a single empty line so the headless serializer never throws.
 */
function extractParagraphs(
  doc: unknown,
  defaultFills: readonly Fill[],
  snapshot?: TextDocJson,
): FallbackRun[][] {
  try {
    // textFragmentToPmJson requires a real Y.XmlFragment; the try/catch guards
    // a missing / non-fragment doc so the headless serializer never throws.
    const json =
      snapshot ??
      textFragmentToPmJson(doc as Parameters<typeof textFragmentToPmJson>[0]);
    const root = asRecord(json);
    const blocks = root && Array.isArray(root.content) ? root.content : [];
    const paragraphs = blocks.map((block) => collectRuns(block, defaultFills));
    return paragraphs.length > 0 ? paragraphs : [[]];
  } catch {
    return [[]];
  }
}

/** All text leaves under a block, in order, each with its resolved run style. */
function collectRuns(
  block: unknown,
  defaultFills: readonly Fill[],
): FallbackRun[] {
  const runs: FallbackRun[] = [];
  const visit = (node: unknown): void => {
    const rec = asRecord(node);
    if (!rec) return;
    if (typeof rec.text === 'string') {
      runs.push({
        text: rec.text,
        style: runStyleFromMarks(leafMarks(rec), defaultFills),
      });
      return;
    }
    if (Array.isArray(rec.content))
      for (const child of rec.content) visit(child);
  };
  visit(block);
  return runs;
}

/** Resolve a text leaf's marks to a full run style, defaults filling the gaps. */
function runStyleFromMarks(
  marks: readonly unknown[],
  defaultFills: readonly Fill[],
): RunStyle {
  const style = defaultRunStyle();
  style.fills = resolveTextRunFills(
    marks.flatMap((mark) => {
      const type = markType(mark);
      return type ? [{ type, attrs: { value: markValue(mark) } }] : [];
    }),
    defaultFills,
  );
  for (const mark of marks) {
    const value = markValue(mark);
    switch (markType(mark)) {
      case 'fontFamily':
        if (typeof value === 'string' && value.length > 0)
          style.fontFamily = value;
        break;
      case 'fontSize':
        if (typeof value === 'number' && value > 0) style.fontSize = value;
        break;
      case 'fontWeight':
        if (typeof value === 'number') style.fontWeight = value;
        break;
      case 'fontStyle':
        if (value === 'italic') style.fontStyle = 'italic';
        break;
      case 'textDecoration':
        if (typeof value === 'string' && value.length > 0)
          style.textDecoration = value;
        break;
    }
  }
  return style;
}

// --- Defensive PM-JSON walkers (no `any`; narrow every node as a plain record) ---

function asRecord(node: unknown): Record<string, unknown> | null {
  return typeof node === 'object' && node !== null
    ? (node as Record<string, unknown>)
    : null;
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
