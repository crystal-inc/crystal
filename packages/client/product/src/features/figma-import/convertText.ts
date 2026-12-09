import { rgbaToHex8 } from '@repo/paint';
import type {
  FigmaFontName,
  FigmaNodeChange as NodeChange,
  FigmaNumberValue,
  FigmaPaint,
} from './parseFigFile';
import {
  buildTextDocFragment,
  buildTextListDocFragment,
  canonicalizeTextFontSize,
  DEFAULT_TEXT_FONT_SIZE,
  normalizeTextMaxLines,
  type LineMeta,
  type TextComponent,
  type LineHeightValue,
  type LetterSpacingValue,
} from '@repo/engine/nodes';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';
import type { PushWarning } from './importWarnings';
import { buildStyledParagraphs } from './convertTextRuns';
import { convertFills } from './convertPaint';

// Order matters: substring matching means longer/more-specific keys must come
// first so e.g. "ExtraBold" doesn't get short-circuited by "Bold".
const fontWeightMap: Record<string, number> = {
  ExtraLight: 200,
  UltraLight: 200,
  ExtraBold: 800,
  UltraBold: 800,
  SemiBold: 600,
  DemiBold: 600,
  Thin: 100,
  Light: 300,
  Regular: 400,
  Medium: 500,
  Bold: 700,
  Black: 900,
  Heavy: 900,
};

export function parseFontWeight(style: string | undefined): number {
  if (!style) return 400;
  for (const [key, weight] of Object.entries(fontWeightMap)) {
    if (style.includes(key)) return weight;
  }
  return 400;
}

/**
 * Italic lives in the same `fontName.style` string as the weight (e.g.
 * "Bold Italic", "Medium Italic"). The engine carries it as a separate
 * `fontStyle` mark ('normal' | 'italic') which the doc scanners read to pick
 * the italic atlas slot — so a `.fig` italic run must set it explicitly or it
 * paints upright.
 */
export function parseFontStyle(style: string | undefined): 'normal' | 'italic' {
  return style?.toLowerCase().includes('italic') ? 'italic' : 'normal';
}

/**
 * Map external textAutoResize enum to the engine's 4-state union.
 *
 *   - 'NONE'              → 'fixed'        (width and height fixed, wraps)
 *   - 'HEIGHT'            → 'auto-height'  (width fixed, height grows)
 *   - 'WIDTH_AND_HEIGHT'  → 'auto-both'    (both grow, no wrap)
 *   - 'TRUNCATE'          → 'fixed' (the caller composes textTruncation: 'ending')
 *
 * The legacy 'TRUNCATE' enum was the old way to express "fixed with ellipsis";
 * we surface that as `fixed` + caller-applied `textTruncation: 'ending'`.
 */
function convertAutoResize(
  resize: string | undefined,
): TextComponent['autoResize'] {
  switch (resize) {
    case 'HEIGHT':
      return 'auto-height';
    case 'WIDTH_AND_HEIGHT':
      return 'auto-both';
    case 'TRUNCATE':
      return 'fixed';
    default:
      return 'fixed';
  }
}

function convertVerticalAlign(
  v: string | undefined,
): TextComponent['verticalAlign'] {
  switch (v) {
    case 'CENTER':
      return 'middle';
    case 'BOTTOM':
      return 'bottom';
    default:
      return 'top';
  }
}

function convertTextTruncation(
  raw: string | undefined,
  autoResize: string | undefined,
): TextComponent['textTruncation'] {
  // 'ENDING' enables ellipsis; legacy autoResize === 'TRUNCATE' implied it too.
  if (raw === 'ENDING') return 'ending';
  if (autoResize === 'TRUNCATE') return 'ending';
  return 'none';
}

function convertLeadingTrim(
  raw: string | undefined,
): TextComponent['leadingTrim'] {
  return raw === 'CAP_HEIGHT' ? 'cap-height' : 'none';
}

function convertLineHeight(lh: FigmaNumberValue | undefined): LineHeightValue {
  if (!lh) return { unit: 'auto' };
  switch (lh.units) {
    case 'PIXELS':
      return { unit: 'px', value: lh.value };
    case 'PERCENT':
      return { unit: 'percent', value: lh.value };
    default:
      return { unit: 'auto' };
  }
}

function convertLetterSpacing(
  ls: FigmaNumberValue | undefined,
): LetterSpacingValue {
  if (!ls) return { unit: 'px', value: 0 };
  switch (ls.units) {
    case 'PERCENT':
      return { unit: 'percent', value: ls.value };
    case 'PIXELS':
    default:
      return { unit: 'px', value: ls.value };
  }
}

function convertTextAlign(
  align: string | undefined,
): 'left' | 'center' | 'right' | 'justify' {
  switch (align) {
    case 'CENTER':
      return 'center';
    case 'RIGHT':
      return 'right';
    case 'JUSTIFIED':
      return 'justify';
    default:
      return 'left';
  }
}

function convertTextDecoration(
  d: string | undefined,
): 'none' | 'underline' | 'strike' | 'underline-strike' {
  switch (d) {
    case 'UNDERLINE':
      return 'underline';
    case 'STRIKETHROUGH':
      return 'strike';
    default:
      return 'none';
  }
}

function convertTextCase(
  c: string | undefined,
): 'none' | 'upper' | 'lower' | 'title' | 'small-caps' {
  switch (c) {
    case 'UPPER':
      return 'upper';
    case 'LOWER':
      return 'lower';
    case 'TITLE':
      return 'title';
    case 'SMALL_CAPS':
    case 'SMALL_CAPS_FORCED':
      return 'small-caps';
    default:
      return 'none';
  }
}

function convertDecorationStyle(
  raw: unknown,
): 'solid' | 'wavy' | 'dotted' | 'dashed' | null {
  switch (raw) {
    case 'SOLID':
      return 'solid';
    case 'WAVY':
      return 'wavy';
    case 'DOTTED':
      return 'dotted';
    case 'DASHED':
      return 'dashed';
    default:
      return null;
  }
}

function convertNumericOrNull(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/**
 * Finite number or a fallback. `?? fallback` lets `NaN`/`Infinity` through
 * (they're not null/undefined); a single NaN in fontSize/spacing poisons the
 * whole layout (NaN width/height, NaN written back to the transform), so every
 * numeric field off a possibly-corrupt `.fig` source goes through this.
 */
function finiteOr(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
}

function convertBooleanOrNull(raw: unknown): boolean | null {
  return typeof raw === 'boolean' ? raw : null;
}

interface ExternalColor {
  r?: number;
  g?: number;
  b?: number;
  a?: number;
}
function convertDecorationColor(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as ExternalColor;
  if (
    typeof c.r !== 'number' ||
    typeof c.g !== 'number' ||
    typeof c.b !== 'number'
  )
    return null;
  // Hex string (8-digit, alpha-preserving) to match how `color` is emitted.
  // The renderer resolves textDecorationColor via parseColorToTint(string); an
  // RGBA object there fails to parse and the decoration silently renders black.
  return rgbaToHex8({
    r: c.r,
    g: c.g,
    b: c.b,
    a: typeof c.a === 'number' ? c.a : 1,
  });
}

interface ExternalHyperlink {
  type?: string;
  url?: string;
  nodeID?: string;
  value?: string;
}
function convertHyperlink(
  raw: unknown,
): { type: 'url' | 'node'; value: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as ExternalHyperlink;
  if (h.type === 'URL' || (typeof h.url === 'string' && h.url.length > 0)) {
    const value =
      typeof h.url === 'string'
        ? h.url
        : typeof h.value === 'string'
          ? h.value
          : '';
    return value ? { type: 'url', value } : null;
  }
  if (
    h.type === 'NODE' ||
    (typeof h.nodeID === 'string' && h.nodeID.length > 0)
  ) {
    const value =
      typeof h.nodeID === 'string'
        ? h.nodeID
        : typeof h.value === 'string'
          ? h.value
          : '';
    return value ? { type: 'node', value } : null;
  }
  return null;
}

/** A single PM mark carried by a text run (the `{ value, tokenRef }` shape). */
export type RunMark = {
  type: string;
  attrs: { value: unknown; tokenRef: null };
};

/**
 * The subset of a text node's fields that drive a run's typography marks. The
 * node itself satisfies this (it carries the base style); a per-run
 * `styleOverrideTable` entry is merged onto the base to produce a run-specific
 * source (see `convertTextRuns`). Every field is optional — an absent field
 * falls through to the schema default in `buildRunMarks`.
 */
export interface TextStyleSource {
  fontSize?: number;
  fontName?: FigmaFontName;
  lineHeight?: FigmaNumberValue;
  letterSpacing?: FigmaNumberValue;
  textDecoration?: string;
  textCase?: string;
  fillPaints?: FigmaPaint[];
  textDecorationStyle?: unknown;
  textDecorationOffset?: unknown;
  textDecorationThickness?: unknown;
  textDecorationColor?: unknown;
  textDecorationSkipInk?: unknown;
  hyperlink?: unknown;
}

export interface BuildRunMarksOptions {
  includeFills?: boolean;
  resolveImage?: (paint: FigmaPaint) => string | null;
  push?: PushWarning;
  /**
   * Dedupe set for font-substitution warnings, so a substituted family is
   * reported once per node instead of once per run that uses it.
   */
  seenFontSubs?: Set<string>;
}

/**
 * Assemble the typography marks for ONE run from its resolved style source.
 * The base run passes the node itself; a per-run run passes the node's base
 * style with the run's `styleOverrideTable` entry overlaid (base ⊕ override).
 * Reuses every per-field converter, so a run's marks are identical to what the
 * single-run path produced before mixed runs existed.
 */
export function buildRunMarks(
  source: TextStyleSource,
  opts: BuildRunMarksOptions = {},
): RunMark[] {
  const { push, seenFontSubs } = opts;

  const fontSize =
    canonicalizeTextFontSize(source.fontSize) ?? DEFAULT_TEXT_FONT_SIZE;
  // Resolve to a family we can actually load + render; a custom or unavailable
  // font (someone imported a file using a face we don't ship) maps to Inter.
  // Under the lossy-import contract we surface the substitution — once per
  // requested family per node (the dedupe set), so a mixed-run doc that reuses
  // the same substituted family across runs doesn't spam the report.
  const requestedFamily = source.fontName?.family;
  const fontFamily = resolveAvailableFontFamily(requestedFamily);
  if (
    requestedFamily &&
    fontFamily.toLowerCase() !== requestedFamily.toLowerCase()
  ) {
    if (!seenFontSubs?.has(requestedFamily)) {
      seenFontSubs?.add(requestedFamily);
      push?.(
        'Font',
        `Font "${requestedFamily}" isn't available and was replaced with ${fontFamily}`,
      );
    }
  }
  const fontWeight = parseFontWeight(source.fontName?.style);
  const fontStyle = parseFontStyle(source.fontName?.style);
  const lineHeight = convertLineHeight(source.lineHeight);
  const letterSpacing = convertLetterSpacing(source.letterSpacing);
  const textDecoration = convertTextDecoration(source.textDecoration);
  const textCase = convertTextCase(source.textCase);

  // Decoration sub-marks default null (= no override).
  const textDecorationStyle = convertDecorationStyle(
    source.textDecorationStyle,
  );
  const textDecorationOffset = convertNumericOrNull(
    source.textDecorationOffset,
  );
  const textDecorationThickness = convertNumericOrNull(
    source.textDecorationThickness,
  );
  const textDecorationColor = convertDecorationColor(
    source.textDecorationColor,
  );
  const textDecorationSkipInk = convertBooleanOrNull(
    source.textDecorationSkipInk,
  );
  const hyperlink = convertHyperlink(source.hyperlink);

  const marks: RunMark[] = [
    { type: 'fontSize', attrs: { value: fontSize, tokenRef: null } },
    { type: 'fontFamily', attrs: { value: fontFamily, tokenRef: null } },
    { type: 'fontWeight', attrs: { value: fontWeight, tokenRef: null } },
    { type: 'fontStyle', attrs: { value: fontStyle, tokenRef: null } },
    { type: 'lineHeight', attrs: { value: lineHeight, tokenRef: null } },
    { type: 'letterSpacing', attrs: { value: letterSpacing, tokenRef: null } },
    {
      type: 'textDecoration',
      attrs: { value: textDecoration, tokenRef: null },
    },
    { type: 'textCase', attrs: { value: textCase, tokenRef: null } },
  ];

  if (opts.includeFills && source.fillPaints !== undefined) {
    marks.push({
      type: 'fills',
      attrs: {
        value: convertFills(source.fillPaints, push, opts.resolveImage),
        tokenRef: null,
      },
    });
  }

  // Only push sub-decoration marks when they carry a real override — null is
  // the schema default and PM does fine without explicit null marks.
  if (textDecorationStyle !== null) {
    marks.push({
      type: 'textDecorationStyle',
      attrs: { value: textDecorationStyle, tokenRef: null },
    });
  }
  if (textDecorationOffset !== null) {
    marks.push({
      type: 'textDecorationOffset',
      attrs: { value: textDecorationOffset, tokenRef: null },
    });
  }
  if (textDecorationThickness !== null) {
    marks.push({
      type: 'textDecorationThickness',
      attrs: { value: textDecorationThickness, tokenRef: null },
    });
  }
  if (textDecorationColor !== null) {
    marks.push({
      type: 'textDecorationColor',
      attrs: { value: textDecorationColor, tokenRef: null },
    });
  }
  if (textDecorationSkipInk !== null) {
    marks.push({
      type: 'textDecorationSkipInk',
      attrs: { value: textDecorationSkipInk, tokenRef: null },
    });
  }
  if (hyperlink !== null) {
    marks.push({
      type: 'hyperlink',
      attrs: { value: hyperlink, tokenRef: null },
    });
  }

  return marks;
}

/** Node-level paragraph attrs (Figma stores these per node, not per run). */
export function paragraphAttrsFor(node: NodeChange): {
  textAlign: 'left' | 'center' | 'right' | 'justify';
  paragraphSpacing: number;
  paragraphIndent: number;
} {
  return {
    textAlign: convertTextAlign(node.textAlignHorizontal),
    paragraphSpacing: finiteOr(node.paragraphSpacing, 0),
    paragraphIndent: finiteOr(node.paragraphIndent, 0),
  };
}

/**
 * Split `characters` into per-line segments, each with its code-unit start
 * offset into the original string. Mirrors `String.split` on the line-break
 * set below exactly, but keeps the offset so the per-run styleID lookup can
 * index back into `characterStyleIDs`.
 *
 * `.fig` stores hard line breaks as line-break characters inside `characters`.
 * The schema has no inline break node — the editor models each break as its own
 * paragraph (Enter = new paragraph), and the layout only breaks BETWEEN
 * paragraphs. So one segment per line; `''` yields a single empty segment,
 * keeping the empty-text case as one empty paragraph (PM needs >= 1 block).
 *
 * The break set is the one Python's `str.splitlines()` recognises, broader than
 * JS's LineTerminator: CRLF (first, so it counts as one break not two), LF, CR,
 * VT (U+000B), FF (U+000C), FS/GS/RS (U+001C-U+001E), NEL (U+0085), LS (U+2028),
 * PS (U+2029). Figma emits LF (Enter) and U+2028 (Shift+Enter); the rest guard
 * against text pasted in from other sources.
 */
export function splitTextIntoLineSegments(
  characters: string,
): { text: string; start: number }[] {
  // eslint-disable-next-line no-control-regex -- the separators above ARE control characters
  const pattern = /\r\n|[\n\r\v\f\x1c\x1d\x1e\u0085\u2028\u2029]/g;
  const segments: { text: string; start: number }[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(characters)) !== null) {
    segments.push({ text: characters.slice(last, match.index), start: last });
    last = match.index + match[0].length;
  }
  segments.push({ text: characters.slice(last), start: last });
  return segments;
}

/**
 * Map the node's per-line list metadata (`textData.lines`) to a `LineMeta[]`
 * parallel to the paragraphs. Missing / all-plain metadata → every line plain
 * (the flat-paragraph path). A line-count mismatch is surfaced (never-silent)
 * and handled defensively: extra lines default to plain, missing lines pad plain.
 *
 * `indentationLevel` is 0-based (0 = the outermost list level), matching the
 * renderer's `computeListInfo` nesting model — schema-confirmed against the
 * fig-kiwi `TextLineData`, pending validation against a real `.fig`.
 */
function buildLineMetas(
  node: NodeChange,
  count: number,
  push?: PushWarning,
): LineMeta[] {
  const lines = node.textData?.lines;
  if (!lines || lines.length === 0) {
    return Array.from({ length: count }, () => ({
      type: 'plain' as const,
      level: 0,
    }));
  }
  if (lines.length !== count) {
    push?.(
      'List',
      `list line count (${lines.length}) doesn't match paragraph count (${count}) — some list formatting may be dropped`,
    );
  }
  const metas: LineMeta[] = [];
  for (let i = 0; i < count; i++) {
    const lineType = lines[i]?.lineType;
    const type =
      lineType === 'ORDERED_LIST'
        ? 'ordered'
        : lineType === 'UNORDERED_LIST'
          ? 'unordered'
          : 'plain';
    const rawLevel = lines[i]?.indentationLevel;
    const level =
      typeof rawLevel === 'number' && rawLevel > 0 ? Math.floor(rawLevel) : 0;
    metas.push({ type, level });
  }
  return metas;
}

export function convertText(
  node: NodeChange,
  push?: PushWarning,
  resolveImage?: (paint: FigmaPaint) => string | null,
): TextComponent {
  // One paragraph per hard-break line, each carrying its per-run marks (mixed
  // inline styles). A doc with no per-run style data collapses to one run per
  // line with the node's base marks — identical to the pre-mixed-run behavior.
  const paragraphs = buildStyledParagraphs(node, push, resolveImage);

  // List metadata routes the paragraphs through the list-aware builder; an
  // all-plain doc stays flat (regression-safe).
  const lineMetas = buildLineMetas(node, paragraphs.length, push);
  const hasList = lineMetas.some((m) => m.type !== 'plain');
  const fragment = hasList
    ? buildTextListDocFragment(paragraphs, lineMetas)
    : buildTextDocFragment(paragraphs);

  return {
    autoResize: convertAutoResize(node.textAutoResize),
    verticalAlign: convertVerticalAlign(node.textAlignVertical),
    textTruncation: convertTextTruncation(
      typeof node.textTruncation === 'string' ? node.textTruncation : undefined,
      node.textAutoResize,
    ),
    maxLines: normalizeTextMaxLines(node.maxLines),
    leadingTrim: convertLeadingTrim(
      typeof node.leadingTrim === 'string' ? node.leadingTrim : undefined,
    ),
    hangingPunctuation:
      typeof node.hangingPunctuation === 'boolean'
        ? node.hangingPunctuation
        : false,
    hangingList:
      typeof node.hangingList === 'boolean' ? node.hangingList : false,
    doc: fragment,
  };
}
