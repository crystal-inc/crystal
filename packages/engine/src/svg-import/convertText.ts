import type { INode } from 'svgson';
import { rgbaToHex } from '@repo/paint';
import { createNode } from '../nodes/factory';
import type { BaseNode, TextComponent } from '../nodes/types';
import { buildTextDocFragment, type TextDocRun } from '../nodes/text/buildTextDocFragment';
import {
  DEFAULT_TEXT_FONT_SIZE,
  canonicalizeTextFontSize,
} from '../nodes/text/textCreationProperties';
import { resolveStyle, toInheritedStyle, type ResolvedStyle } from './styleResolver';
import { resolvePaintValue } from './convertPaint';
import { convertPathD } from './convertPath';
import type { SkipReportBuilder } from './skipReport';

/**
 * Baseline → box-top offset as a fraction of font size. SVG `<text y>` is the
 * BASELINE; the engine text node's `transform.y` is the box top. A typical Latin
 * ascent is ~0.8em, so the box top sits `fontSize × this` above the baseline.
 * A coarse approximation (we don't measure the font here) — good enough to place
 * the box; the renderer re-measures + resizes at paint time.
 */
export const SVG_TEXT_ASCENT_RATIO = 0.8;

/** Box height as a multiple of font size for the single-line placeholder. */
export const SVG_TEXT_LINE_HEIGHT_RATIO = 1.2;

/**
 * Estimated average glyph advance as a fraction of the em, used to place the box
 * left edge for non-`start` anchors and to seed a plausible width. The renderer
 * re-measures the real font and resizes (`auto-width`), so this only needs to be
 * in the right ballpark for the initial box + anchor offset.
 */
export const SVG_TEXT_AVG_ADVANCE_RATIO = 0.55;

const ANCHOR_TO_ALIGN: Record<ResolvedStyle['textAnchor'], 'left' | 'center' | 'right'> = {
  start: 'left',
  middle: 'center',
  end: 'right',
};

/** Fraction of the text width the anchor point sits from the LEFT edge. */
const ANCHOR_TO_FRACTION: Record<ResolvedStyle['textAnchor'], number> = {
  start: 0,
  middle: 0.5,
  end: 1,
};

interface RunSpec {
  text: string;
  marks: TextDocRun['marks'];
}

/**
 * Convert an SVG `<text>` element into a native (ProseMirror / `Y.XmlFragment`)
 * engine text `BaseNode`. Reuses the shared style + resolved-paint path — no
 * parallel color parsing — and `buildTextDocFragment` for the doc, so the node
 * flows through the normal walker output → source-IR path unchanged.
 *
 * Mapping (SVG → engine):
 *   - `<text>` / `<tspan>` text content → per-run text
 *   - `fill`        → `color` mark (solid only; gradients reported unsupported)
 *   - `font-family` → `fontFamily` mark
 *   - `font-size`   → `fontSize` mark (scaled by the accumulated transform)
 *   - `font-weight` → `fontWeight` mark (normalized to 400 / 700)
 *   - `font-style`  → `fontStyle` mark (`italic`)
 *   - `text-anchor` → paragraph `textAlign` (+ box left offset)
 *   - `x` / `y` (+ transform) → the node's `transform` (SVG `y` is the BASELINE,
 *     so the box top is `y − fontSize × SVG_TEXT_ASCENT_RATIO`)
 *
 * Unrepresentable features (`textLength`, per-glyph `rotate`, `<textPath>`,
 * gradient text fill) are surfaced through `report` — never dropped silently.
 * `<textPath>` (text-on-path) is deferred program-wide: reported, not rendered.
 *
 * Returns `null` when the element yields no renderable runs (e.g. only a
 * `<textPath>` child), so the walker emits nothing but the feature is reported.
 *
 * KNOWN v1 LIMITATION: only the translate/scale part of the accumulated
 * transform is applied (the point is transformed, axis scales derived). A
 * rotation/skew in a `<text transform>` isn't decomposed into the node's
 * `rotation` — rare, and the box position stays approximately correct.
 */
export function convertTextElement(
  node: INode,
  transformStr: string,
  textStyle: ResolvedStyle,
  report: SkipReportBuilder,
  defs: Map<string, INode>,
): BaseNode | null {
  // Report unrepresentable text features up front (never silent). The text
  // itself still imports — only the named constraint is dropped.
  if (node.attributes.textLength !== undefined) report.add('text-feature', 'textLength');
  if (node.attributes.rotate !== undefined) report.add('text-feature', 'rotate');

  const { sx, sy } = transformScale(transformStr);

  const runs: RunSpec[] = [];
  collectRuns(node, textStyle, defs, report, sy, runs);
  if (runs.length === 0) return null;

  const align = ANCHOR_TO_ALIGN[textStyle.textAnchor];
  const docRuns: TextDocRun[] = runs.map((r) => ({ text: r.text, marks: r.marks }));
  const fragment = buildTextDocFragment([
    { attrs: { textAlign: align, paragraphSpacing: 0, paragraphIndent: 0 }, runs: docRuns },
  ]);

  // Placement — compute the box in LOCAL (pre-transform) coords, then map the
  // top-left corner through the accumulated transform and scale the extents.
  const anchorX = numAttr(node.attributes.x, 0);
  const anchorY = numAttr(node.attributes.y, 0);
  const fontSize = textStyle.fontSize;
  const totalChars = runs.reduce((acc, r) => acc + r.text.length, 0);
  const estWidth = Math.max(totalChars * fontSize * SVG_TEXT_AVG_ADVANCE_RATIO, fontSize);
  const localLeft = anchorX - estWidth * ANCHOR_TO_FRACTION[textStyle.textAnchor];
  const localTop = anchorY - fontSize * SVG_TEXT_ASCENT_RATIO;
  const topLeft = applyTransformToPoint(localLeft, localTop, transformStr);

  const component: TextComponent = {
    autoResize: 'auto-width',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc: fragment,
  };

  return createNode('text', {
    transform: {
      x: topLeft.x,
      y: topLeft.y,
      width: estWidth * sx,
      height: fontSize * SVG_TEXT_LINE_HEIGHT_RATIO * sy,
      rotation: 0,
    },
    text: component,
  });
}

/**
 * Walk a `<text>` / `<tspan>` element's children, appending one run per text
 * segment. `<tspan>`s recurse with their own resolved style (inheriting the
 * parent's), so per-run fill / weight / style overrides land on the right run.
 * Pure-whitespace formatting text between elements is dropped.
 */
function collectRuns(
  el: INode,
  style: ResolvedStyle,
  defs: Map<string, INode>,
  report: SkipReportBuilder,
  fontScale: number,
  out: RunSpec[],
): void {
  for (const child of el.children ?? []) {
    if (child.type === 'text' || child.type === 'cdata') {
      const text = normalizeWhitespace(child.value);
      if (text.length > 0) out.push({ text, marks: marksFor(style, defs, report, fontScale) });
      continue;
    }
    if (child.name === 'tspan') {
      if (child.attributes.textLength !== undefined) report.add('text-feature', 'textLength');
      if (child.attributes.rotate !== undefined) report.add('text-feature', 'rotate');
      const tspanStyle = resolveStyle(child.attributes, toInheritedStyle(style));
      collectRuns(child, tspanStyle, defs, report, fontScale, out);
      continue;
    }
    if (child.name === 'textPath') {
      // Text-on-path is deferred program-wide — report, never render.
      report.add('text-feature', 'textPath');
      continue;
    }
    // Unknown inline element inside <text> — skip its content but keep walking.
  }
}

/** Build the typography marks for a run from its resolved style. */
function marksFor(
  style: ResolvedStyle,
  defs: Map<string, INode>,
  report: SkipReportBuilder,
  fontScale: number,
): TextDocRun['marks'] {
  const fontSize =
    canonicalizeTextFontSize(style.fontSize * fontScale) ??
    DEFAULT_TEXT_FONT_SIZE;
  const marks: Array<{ type: string; attrs: { value: unknown; variableRef: null } }> = [
    mark('fontSize', fontSize),
    mark('fontFamily', style.fontFamily),
  ];
  const colorHex = resolveColorHex(style, defs, report);
  if (colorHex !== null) marks.push(mark('color', colorHex));
  if (style.fontWeight >= 700) marks.push(mark('fontWeight', 700));
  if (style.fontStyle === 'italic') marks.push(mark('fontStyle', 'italic'));
  return marks;
}

function mark(type: string, value: unknown): { type: string; attrs: { value: unknown; variableRef: null } } {
  return { type, attrs: { value, variableRef: null } };
}

/**
 * Resolve the run's fill to a hex `color` mark value via the shared paint path.
 *   - `none` / unresolved → `null` (no color mark; inherit the schema default)
 *   - gradient fill       → reported unsupported (`text-feature`), `null`
 *   - solid               → `#rrggbb`
 */
function resolveColorHex(style: ResolvedStyle, defs: Map<string, INode>, report: SkipReportBuilder): string | null {
  const paint = resolvePaintValue(
    style.fill,
    style.fillOpacity * style.opacity,
    style.currentColor,
    defs,
    { width: 0, height: 0 },
  );
  if (!paint) return null;
  if (paint.type !== 'solid') {
    report.add('text-feature', 'gradientFill');
    return null;
  }
  return rgbaToHex(paint.color);
}

/** Collapse XML whitespace (newlines/tabs → space, runs → one) and trim ends. */
function normalizeWhitespace(raw: string): string {
  return raw.replace(/[\t\n\r]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

function numAttr(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Map a LOCAL SVG point through the accumulated transform string, reusing the
 * same svgpath pipeline paths use (no hand-rolled matrix math). An empty
 * transform is identity.
 */
function applyTransformToPoint(x: number, y: number, transformStr: string): { x: number; y: number } {
  if (!transformStr) return { x, y };
  const vertex = convertPathD(`M ${x} ${y}`, transformStr).subPaths[0]?.vertices[0];
  return vertex ? { x: vertex.x, y: vertex.y } : { x, y };
}

/** Derive the per-axis scale of the accumulated transform from unit vectors. */
function transformScale(transformStr: string): { sx: number; sy: number } {
  if (!transformStr) return { sx: 1, sy: 1 };
  const origin = applyTransformToPoint(0, 0, transformStr);
  const unitX = applyTransformToPoint(1, 0, transformStr);
  const unitY = applyTransformToPoint(0, 1, transformStr);
  return {
    sx: Math.hypot(unitX.x - origin.x, unitX.y - origin.y) || 1,
    sy: Math.hypot(unitY.x - origin.x, unitY.y - origin.y) || 1,
  };
}
