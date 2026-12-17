import {
  Schema,
  type Mark,
  type Node as PMNode,
  type NodeSpec,
} from 'prosemirror-model';
import { bulletList, orderedList, listItem } from 'prosemirror-schema-list';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_FONT_STYLE,
} from './fontDefaults';
import { paragraphLayoutCss } from './paragraphLayoutCss';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from './textCreationProperties';

/**
 * Build inline CSS for a paragraph from its attrs. It matches the deterministic
 * renderer layout rules for text alignment, paragraph spacing, and indentation.
 * When the PM editable sits on top of the canvas-painted
 * glyphs (transparent contenteditable shim for IME), these styles ensure
 * the editable's line wrapping, x-extent, and per-line top offsets agree
 * with what the canvas paints, so `coordsAtPos` for caret/selection rendering
 * stays glued to the visible glyphs.
 *
 * Paragraph spacing is the gap ABOVE the paragraph (see `paragraphSpacing.ts`),
 * so it is a `margin-top`. A node's DOM cannot know it is the document's first
 * paragraph, whose spacing is never painted: the editor zeroes that one margin
 * (`firstParagraphPos`).
 */
function paragraphStyle(node: PMNode): string | null {
  const align = node.attrs.textAlign as string;
  const indent = Number(node.attrs.paragraphIndent ?? 0);
  const spacing = Number(node.attrs.paragraphSpacing ?? 0);
  const parts: string[] = [
    'margin:0', // override browser default p margins; preset's paragraphSpacing
    // is the only block gap we want.
  ];
  if (align && align !== 'left') parts.push(`text-align:${align}`);
  if (indent !== 0) parts.push(`text-indent:${indent}px`);
  if (spacing !== 0) parts.push(`margin-top:${spacing}px`);
  const layout = paragraphLayoutCss(align, node.attrs.textWrapStrategy);
  if (layout) parts.push(layout.replace(/;$/, ''));
  return parts.join(';');
}

const baseNodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: {
    group: 'block',
    content: 'inline*',
    attrs: {
      // 'left' | 'center' | 'right' | 'justify': input validation lives in user-input layers.
      textAlign: { default: 'left' },
      textWrapStrategy: { default: 'wrap' },
      // px gap ABOVE this paragraph: between it and the paragraph before it.
      // The document's first paragraph has nothing above it, so its value is
      // never painted (see `paragraphSpacing.ts`).
      paragraphSpacing: { default: 0 },
      // px first-line indent. Only meaningful when textAlign is 'left' (or in
      // LTR contexts more generally): runtime layers may ignore it elsewhere.
      paragraphIndent: { default: 0 },
    },
    toDOM: (node) => {
      const style = paragraphStyle(node);
      return style ? ['p', { style }, 0] : ['p', 0];
    },
    parseDOM: [{ tag: 'p' }],
  },
  text: { group: 'inline' },

  // List nodes: start from prosemirror-schema-list's exported specs, override
  // attrs (custom bulletStyle / order) and force the group + list_item content.
  bullet_list: {
    ...bulletList,
    group: 'block',
    content: 'list_item+',
    attrs: { bulletStyle: { default: 'dot' } },
  },
  ordered_list: {
    ...orderedList,
    group: 'block',
    content: 'list_item+',
    attrs: { order: { default: 1 } },
  },
  list_item: {
    ...listItem,
    content: 'paragraph block*',
    attrs: {
      // Custom bullet/number override (renderer falls back to parent list's
      // bulletStyle / order when null).
      listStyle: {
        default: null as
          | null
          | 'dot'
          | 'dash'
          | 'circle'
          | 'decimal'
          | 'lower-alpha'
          | 'upper-alpha'
          | 'lower-roman'
          | 'upper-roman',
      },
      // px gap above this list item. Independent from paragraphSpacing so list
      // items can pack tighter or looser than the surrounding paragraphs.
      listSpacing: { default: 0 },
    },
  },
};

/**
 * Discriminated value carried by the `lineHeight` mark.
 *  - `{ unit: 'auto' }`: font's intrinsic line height (no override).
 *  - `{ unit: 'px',      value }`: absolute pixel line height.
 *  - `{ unit: 'percent', value }`: percentage of the run's fontSize.
 */
export type LineHeightValue =
  | { unit: 'auto' }
  | { unit: 'px'; value: number }
  | { unit: 'percent'; value: number };

/**
 * Discriminated value carried by the `letterSpacing` mark.
 *  - `{ unit: 'px',      value }`: absolute pixel tracking.
 *  - `{ unit: 'percent', value }`: percentage of the run's fontSize.
 */
export type LetterSpacingValue =
  { unit: 'px'; value: number } | { unit: 'percent'; value: number };

const markAttrs = (defaultValue: unknown) => ({
  value: { default: defaultValue },
  tokenRef: { default: null as string | null },
});

/**
 * Map a mark name + its `attrs.value` to inline CSS that produces the same
 * glyph metrics as the renderer layout. Returns `null` for marks that
 * are purely visual (color, decorations). Those would override the editable's
 * `color: transparent` and reveal the system-font glyphs underneath the
 * canvas. The editable is the IME shim; only metric-affecting properties
 * (font shorthand inputs, letter-spacing, line-height, text-transform) need
 * to round-trip through CSS.
 *
 * These are the DOM shim's own metrics, not the document's. The size of a text
 * node, and the line height its Auto setting resolves to, come from the
 * renderer's canonical layout (render-core's SkParagraph, reached through
 * `TextLayoutMetricsProvider`); nothing here is consulted for either. What this
 * has to do is keep the invisible editable's own `coordsAtPos` and
 * `Range.getClientRects()` close enough to the painted glyphs that the IME and
 * native selection land in the right place.
 *
 *   - `letterSpacing.percent → em` so it tracks the run's resolved fontSize
 *      without us needing to know it here (CSS does the arithmetic).
 *   - `lineHeight.auto → 1.2` is CSS's own rough stand-in for `normal`, and is
 *      APPROXIMATE by nature: real Auto line height is a property of the face
 *      (Skia measures Inter at 100 px as 121, where 1.2 gives 120), so the shim
 *      drifts from the canvas by that difference on tall documents. Correcting
 *      it needs the resolved per-font value, which is not knowable in this
 *      package.
 *   - `lineHeight.percent`     emits a unitless multiplier (CSS spec: `<number>`).
 *   - `textCase` maps the engine's `upper/lower/title` to CSS
 *      `uppercase/lowercase/capitalize`. `small-caps` has no metric-faithful
 *      CSS equivalent (font-variant-caps drops to OpenType, browser-dependent),
 *      so we let the editable use the unmodified glyphs: canvas paint still
 *      uses the small-caps font and a caret over the rendered small caps may
 *      drift a few px until we have a per-font variant table. ASCII-only
 *      docs are unaffected.
 */
export function buildMarkStyle(name: string, value: unknown): string | null {
  switch (name) {
    case 'fontSize':
      return typeof value === 'number' && value > 0
        ? `font-size:${value}px`
        : null;
    case 'fontFamily':
      return typeof value === 'string' && value.length > 0
        ? `font-family:${cssFontFamily(value)}`
        : null;
    case 'fontWeight':
      return typeof value === 'number' ? `font-weight:${value}` : null;
    case 'fontStyle':
      return value === 'italic' ? 'font-style:italic' : null;
    case 'letterSpacing': {
      const v = value as LetterSpacingValue | undefined;
      if (!v) return null;
      if (v.unit === 'px')
        return v.value !== 0 ? `letter-spacing:${v.value}px` : null;
      return v.value !== 0 ? `letter-spacing:${v.value / 100}em` : null;
    }
    case 'lineHeight': {
      const v = value as LineHeightValue | undefined;
      if (!v || v.unit === 'auto') return 'line-height:1.2';
      if (v.unit === 'px') return `line-height:${v.value}px`;
      return `line-height:${v.value / 100}`;
    }
    case 'textCase': {
      const map: Record<string, string> = {
        upper: 'uppercase',
        lower: 'lowercase',
        title: 'capitalize',
      };
      const css = map[value as string];
      return css ? `text-transform:${css}` : null;
    }
    default:
      return null;
  }
}

/**
 * Quote a font-family string for CSS. Single-word identifiers don't need
 * quotes; anything with whitespace or non-ident chars gets wrapped in
 * single quotes. A quote or backslash inside is escaped and a newline is
 * written as its code point, so the family cannot end the string. Matches the
 * CSS spec's `<family-name>` production: identifier or string.
 */
function cssFontFamily(family: string): string {
  if (/^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(family)) return family;
  const escaped = family
    .replace(/['\\]/g, '\\$&')
    .replace(/[\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);
  return `'${escaped}'`;
}

const styledSpan =
  (markName: string) =>
  (mark: Mark): readonly [string, ...unknown[]] => {
    const style = buildMarkStyle(markName, mark.attrs.value);
    return style ? (['span', { style }, 0] as const) : (['span', 0] as const);
  };

// Marks that don't affect glyph metrics (color, decoration, hyperlink) keep
// the structural-only span. Setting their CSS would paint visible glyphs on
// top of the render-core canvas: the canvas already renders them in the chosen
// color/decoration. The editable stays metric-faithful but invisible.
const SPAN_TODOM = (): readonly ['span', 0] => ['span', 0] as const;

const DEFAULT_LINE_HEIGHT: LineHeightValue =
  DEFAULT_TEXT_CREATION_PROPERTIES.lineHeight;
const DEFAULT_LETTER_SPACING: LetterSpacingValue =
  DEFAULT_TEXT_CREATION_PROPERTIES.letterSpacing;

const marks = {
  // Run-level typography: emit CSS so PM measurement matches canvas paint.
  fontSize: {
    attrs: markAttrs(DEFAULT_TEXT_CREATION_PROPERTIES.fontSize),
    toDOM: styledSpan('fontSize'),
  },
  fontFamily: {
    attrs: markAttrs(DEFAULT_FONT_FAMILY),
    toDOM: styledSpan('fontFamily'),
  },
  fontWeight: {
    attrs: markAttrs(DEFAULT_FONT_WEIGHT),
    toDOM: styledSpan('fontWeight'),
  },
  // 'normal' | 'italic'
  fontStyle: {
    attrs: markAttrs(DEFAULT_FONT_STYLE),
    toDOM: styledSpan('fontStyle'),
  },
  fills: { attrs: markAttrs([]), toDOM: SPAN_TODOM },
  lineHeight: {
    attrs: markAttrs(DEFAULT_LINE_HEIGHT),
    toDOM: styledSpan('lineHeight'),
  },
  letterSpacing: {
    attrs: markAttrs(DEFAULT_LETTER_SPACING),
    toDOM: styledSpan('letterSpacing'),
  },
  // 'none' | 'underline' | 'strike' | 'underline-strike': visual only.
  textDecoration: { attrs: markAttrs('none'), toDOM: SPAN_TODOM },
  // 'none' | 'upper' | 'lower' | 'title' | 'small-caps' (renamed from textTransform)
  textCase: { attrs: markAttrs('none'), toDOM: styledSpan('textCase') },

  // Decoration sub-marks ------------------------------------------------------
  // Each value defaults to null meaning "no override, inherit from textDecoration".
  // 'solid' | 'wavy' | 'dotted' | 'dashed' | null
  textDecorationStyle: { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // px
  textDecorationOffset: { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // px
  textDecorationThickness: { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // RGBA | null
  textDecorationColor: { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // boolean | null
  textDecorationSkipInk: { attrs: markAttrs(null), toDOM: SPAN_TODOM },

  // Link --------------------------------------------------------------------
  // { type: 'url' | 'node'; value: string } | null
  hyperlink: { attrs: markAttrs(null), toDOM: SPAN_TODOM },
};

export const textSchema = new Schema({ nodes: baseNodes, marks });
