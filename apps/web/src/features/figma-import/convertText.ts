import { rgbaToHex, rgbaToHex8 } from '@repo/paint';
import type { FigmaNodeChange as NodeChange, FigmaNumberValue, FigmaPaint } from './parseFigFile';
import {
  buildTextDocFragment,
  type TextComponent,
  type LineHeightValue,
  type LetterSpacingValue,
} from '@repo/engine/nodes';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';
import type { PushWarning } from './importWarnings';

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
function convertAutoResize(resize: string | undefined): TextComponent['autoResize'] {
  switch (resize) {
    case 'HEIGHT': return 'auto-height';
    case 'WIDTH_AND_HEIGHT': return 'auto-both';
    case 'TRUNCATE': return 'fixed';
    default: return 'fixed';
  }
}

function convertVerticalAlign(v: string | undefined): TextComponent['verticalAlign'] {
  switch (v) {
    case 'CENTER': return 'middle';
    case 'BOTTOM': return 'bottom';
    default: return 'top';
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

function convertLeadingTrim(raw: string | undefined): TextComponent['leadingTrim'] {
  return raw === 'CAP_HEIGHT' ? 'cap-height' : 'none';
}

function convertMaxLines(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) return null;
  return Math.floor(raw);
}

function convertLineHeight(lh: FigmaNumberValue | undefined): LineHeightValue {
  if (!lh) return { unit: 'auto' };
  switch (lh.units) {
    case 'PIXELS':  return { unit: 'px',      value: lh.value };
    case 'PERCENT': return { unit: 'percent', value: lh.value };
    default:        return { unit: 'auto' };
  }
}

function convertLetterSpacing(ls: FigmaNumberValue | undefined): LetterSpacingValue {
  if (!ls) return { unit: 'px', value: 0 };
  switch (ls.units) {
    case 'PERCENT': return { unit: 'percent', value: ls.value };
    case 'PIXELS':
    default:        return { unit: 'px', value: ls.value };
  }
}

/**
 * Text color is a *fill* on the Figma text node, but the engine stores it as a
 * `color` mark (hex). Use the first visible solid fill; default to black so
 * unfilled text matches the schema default rather than rendering invisibly.
 */
function convertTextColor(paints: FigmaPaint[] | undefined): string {
  const solid = paints?.find((p) => p.type === 'SOLID' && p.visible !== false && p.color);
  if (!solid?.color) return '#000000';
  const c = solid.color;
  return rgbaToHex({ r: c.r, g: c.g, b: c.b, a: c.a ?? 1 });
}

function convertTextAlign(align: string | undefined): 'left' | 'center' | 'right' | 'justify' {
  switch (align) {
    case 'CENTER': return 'center';
    case 'RIGHT': return 'right';
    case 'JUSTIFIED': return 'justify';
    default: return 'left';
  }
}

function convertTextDecoration(
  d: string | undefined,
): 'none' | 'underline' | 'strike' | 'underline-strike' {
  switch (d) {
    case 'UNDERLINE': return 'underline';
    case 'STRIKETHROUGH': return 'strike';
    default: return 'none';
  }
}

function convertTextCase(
  c: string | undefined,
): 'none' | 'upper' | 'lower' | 'title' | 'small-caps' {
  switch (c) {
    case 'UPPER': return 'upper';
    case 'LOWER': return 'lower';
    case 'TITLE': return 'title';
    case 'SMALL_CAPS':
    case 'SMALL_CAPS_FORCED':
      return 'small-caps';
    default: return 'none';
  }
}

function convertDecorationStyle(raw: unknown): 'solid' | 'wavy' | 'dotted' | 'dashed' | null {
  switch (raw) {
    case 'SOLID': return 'solid';
    case 'WAVY':  return 'wavy';
    case 'DOTTED': return 'dotted';
    case 'DASHED': return 'dashed';
    default: return null;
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

interface ExternalColor { r?: number; g?: number; b?: number; a?: number }
function convertDecorationColor(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as ExternalColor;
  if (typeof c.r !== 'number' || typeof c.g !== 'number' || typeof c.b !== 'number') return null;
  // Hex string (8-digit, alpha-preserving) to match how `color` is emitted.
  // The renderer resolves textDecorationColor via parseColorToTint(string); an
  // RGBA object there fails to parse and the decoration silently renders black.
  return rgbaToHex8({ r: c.r, g: c.g, b: c.b, a: typeof c.a === 'number' ? c.a : 1 });
}

interface ExternalHyperlink { type?: string; url?: string; nodeID?: string; value?: string }
function convertHyperlink(raw: unknown): { type: 'url' | 'node'; value: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as ExternalHyperlink;
  if (h.type === 'URL' || (typeof h.url === 'string' && h.url.length > 0)) {
    const value = typeof h.url === 'string' ? h.url : (typeof h.value === 'string' ? h.value : '');
    return value ? { type: 'url', value } : null;
  }
  if (h.type === 'NODE' || (typeof h.nodeID === 'string' && h.nodeID.length > 0)) {
    const value = typeof h.nodeID === 'string' ? h.nodeID : (typeof h.value === 'string' ? h.value : '');
    return value ? { type: 'node', value } : null;
  }
  return null;
}

export function convertText(node: NodeChange, push?: PushWarning): TextComponent {
  const fontSizeRaw = finiteOr(node.fontSize, 14);
  const fontSize = fontSizeRaw > 0 ? fontSizeRaw : 14;
  // Resolve to a family we can actually load + render; a custom or unavailable
  // font (someone imported a file using a face we don't ship) maps to Inter.
  // Under the lossy-import contract we now surface the substitution (the web-import
  // path stays silent for now — the two converters are independent).
  const requestedFamily = node.fontName?.family;
  const fontFamily = resolveAvailableFontFamily(requestedFamily);
  if (requestedFamily && fontFamily.toLowerCase() !== requestedFamily.toLowerCase()) {
    push?.('Font', `Font "${requestedFamily}" isn't available and was replaced with ${fontFamily}`);
  }
  const fontWeight = parseFontWeight(node.fontName?.style);
  const fontStyle = parseFontStyle(node.fontName?.style);
  const lineHeight = convertLineHeight(node.lineHeight);
  const letterSpacing = convertLetterSpacing(node.letterSpacing);
  const textDecoration = convertTextDecoration(node.textDecoration);
  const textCase = convertTextCase(node.textCase);
  const textAlign = convertTextAlign(node.textAlignHorizontal);
  const paragraphSpacing = finiteOr(node.paragraphSpacing, 0);
  const paragraphIndent = finiteOr(node.paragraphIndent, 0);
  const characters = node.textData?.characters ?? '';

  // Decoration sub-marks default null (= no override).
  const textDecorationStyle = convertDecorationStyle(node.textDecorationStyle);
  const textDecorationOffset = convertNumericOrNull(node.textDecorationOffset);
  const textDecorationThickness = convertNumericOrNull(node.textDecorationThickness);
  const textDecorationColor = convertDecorationColor(node.textDecorationColor);
  const textDecorationSkipInk = convertBooleanOrNull(node.textDecorationSkipInk);
  const hyperlink = convertHyperlink(node.hyperlink);

  // Assemble the typography marks carried by every character run, then hand
  // the paragraphs to `buildTextDocFragment` (below) for fragment construction.
  const color = convertTextColor(node.fillPaints);
  const marks: { type: string; attrs: { value: unknown; variableRef: null } }[] = [
    { type: 'fontSize',       attrs: { value: fontSize,       variableRef: null } },
    { type: 'fontFamily',     attrs: { value: fontFamily,     variableRef: null } },
    { type: 'fontWeight',     attrs: { value: fontWeight,     variableRef: null } },
    { type: 'fontStyle',      attrs: { value: fontStyle,      variableRef: null } },
    { type: 'color',          attrs: { value: color,          variableRef: null } },
    { type: 'lineHeight',     attrs: { value: lineHeight,     variableRef: null } },
    { type: 'letterSpacing',  attrs: { value: letterSpacing,  variableRef: null } },
    { type: 'textDecoration', attrs: { value: textDecoration, variableRef: null } },
    { type: 'textCase',       attrs: { value: textCase,       variableRef: null } },
  ];

  // Only push sub-decoration marks when they carry a real override — null is
  // the schema default and PM does fine without explicit null marks.
  if (textDecorationStyle !== null) {
    marks.push({ type: 'textDecorationStyle',     attrs: { value: textDecorationStyle,     variableRef: null } });
  }
  if (textDecorationOffset !== null) {
    marks.push({ type: 'textDecorationOffset',    attrs: { value: textDecorationOffset,    variableRef: null } });
  }
  if (textDecorationThickness !== null) {
    marks.push({ type: 'textDecorationThickness', attrs: { value: textDecorationThickness, variableRef: null } });
  }
  if (textDecorationColor !== null) {
    marks.push({ type: 'textDecorationColor',     attrs: { value: textDecorationColor,     variableRef: null } });
  }
  if (textDecorationSkipInk !== null) {
    marks.push({ type: 'textDecorationSkipInk',   attrs: { value: textDecorationSkipInk,   variableRef: null } });
  }
  if (hyperlink !== null) {
    marks.push({ type: 'hyperlink',               attrs: { value: hyperlink,               variableRef: null } });
  }

  const paragraphAttrs = { textAlign, paragraphSpacing, paragraphIndent };

  // `.fig` stores hard line breaks as line-break characters inside `characters`.
  // The schema has no inline break node — the editor models each break as its
  // own paragraph (Enter = new paragraph), and the layout only breaks BETWEEN
  // paragraphs (an inline '\n' tokenizes as collapsible whitespace, not a
  // break). So split into one paragraph per line; otherwise multi-line text
  // imports collapsed onto a single line. `''.split(...)` yields `['']`, which
  // keeps the empty-text case as one empty paragraph (PM needs >= 1 block).
  //
  // Split on every line-break code point \u2014 the set Python's str.splitlines()
  // recognises, broader than JS's LineTerminator (\n \r U+2028 U+2029): CRLF
  // (first, so it counts as one break not two), LF, CR, VT (U+000B), FF
  // (U+000C), FS/GS/RS (U+001C-U+001E), NEL (U+0085), LS (U+2028), PS (U+2029).
  // Figma emits \n (Enter) and U+2028 (Shift+Enter); the rest guard against
  // text pasted in from other sources.
  const lines = characters.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\u0085\u2028\u2029]/);
  const fragment = buildTextDocFragment(
    lines.map((line) => ({
      attrs: paragraphAttrs,
      runs: line.length > 0 ? [{ text: line, marks }] : [],
    })),
  );

  return {
    autoResize: convertAutoResize(node.textAutoResize),
    verticalAlign: convertVerticalAlign(node.textAlignVertical),
    textTruncation: convertTextTruncation(
      typeof node.textTruncation === 'string' ? node.textTruncation : undefined,
      node.textAutoResize,
    ),
    maxLines: convertMaxLines(node.maxLines),
    leadingTrim: convertLeadingTrim(
      typeof node.leadingTrim === 'string' ? node.leadingTrim : undefined,
    ),
    hangingPunctuation: typeof node.hangingPunctuation === 'boolean' ? node.hangingPunctuation : false,
    hangingList: typeof node.hangingList === 'boolean' ? node.hangingList : false,
    doc: fragment,
  };
}
