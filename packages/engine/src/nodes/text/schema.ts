import { Schema, type NodeSpec } from 'prosemirror-model';
import { bulletList, orderedList, listItem } from 'prosemirror-schema-list';

const baseNodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: {
    group: 'block',
    content: 'inline*',
    attrs: {
      // 'left' | 'center' | 'right' | 'justify' — input validation lives in user-input layers.
      textAlign: { default: 'left' },
      // px gap below this paragraph.
      paragraphSpacing: { default: 0 },
      // px first-line indent. Only meaningful when textAlign is 'left' (or in
      // LTR contexts more generally) — runtime layers may ignore it elsewhere.
      paragraphIndent: { default: 0 },
    },
    toDOM: () => ['p', 0],
    parseDOM: [{ tag: 'p' }],
  },
  text: { group: 'inline' },

  // List nodes — start from prosemirror-schema-list's exported specs, override
  // attrs (custom bulletStyle / order) and force the group + list_item content.
  bullet_list: {
    ...bulletList,
    group: 'block',
    attrs: { bulletStyle: { default: 'dot' } },
  },
  ordered_list: {
    ...orderedList,
    group: 'block',
    attrs: { order: { default: 1 } },
  },
  list_item: {
    ...listItem,
    content: 'paragraph block*',
    attrs: {
      // Custom bullet/number override (renderer falls back to parent list's
      // bulletStyle / order when null).
      listStyle: { default: null as null | 'dot' | 'dash' | 'circle' | 'decimal' | 'lower-alpha' | 'upper-alpha' | 'lower-roman' | 'upper-roman' },
      // px gap above this list item. Independent from paragraphSpacing so list
      // items can pack tighter or looser than the surrounding paragraphs.
      listSpacing: { default: 0 },
    },
  },
};

/**
 * Discriminated value carried by the `lineHeight` mark.
 *  - `{ unit: 'auto' }` — font's intrinsic line height (no override).
 *  - `{ unit: 'px',      value }` — absolute pixel line height.
 *  - `{ unit: 'percent', value }` — percentage of the run's fontSize.
 */
export type LineHeightValue =
  | { unit: 'auto' }
  | { unit: 'px';      value: number }
  | { unit: 'percent'; value: number };

/**
 * Discriminated value carried by the `letterSpacing` mark.
 *  - `{ unit: 'px',      value }` — absolute pixel tracking.
 *  - `{ unit: 'percent', value }` — percentage of the run's fontSize.
 */
export type LetterSpacingValue =
  | { unit: 'px';      value: number }
  | { unit: 'percent'; value: number };

const markAttrs = (defaultValue: unknown) => ({
  value: { default: defaultValue },
  variableRef: { default: null as string | null },
});

// PixiJS renders the visible glyphs from mark.attrs.value — the PM DOM is
// structural only (transparent editable). A minimal span with a content hole
// satisfies PM's MarkViewDesc.create requirement without any visual side effect.
const SPAN_TODOM = (): readonly ['span', 0] => ['span', 0] as const;

const DEFAULT_LINE_HEIGHT: LineHeightValue = { unit: 'auto' };
const DEFAULT_LETTER_SPACING: LetterSpacingValue = { unit: 'px', value: 0 };

const marks = {
  // Run-level typography ------------------------------------------------------
  fontSize:       { attrs: markAttrs(16),                       toDOM: SPAN_TODOM },
  fontFamily:     { attrs: markAttrs('Inter'),                  toDOM: SPAN_TODOM },
  fontWeight:     { attrs: markAttrs(400),                      toDOM: SPAN_TODOM },
  // 'normal' | 'italic'
  fontStyle:      { attrs: markAttrs('normal'),                 toDOM: SPAN_TODOM },
  color:          { attrs: markAttrs('#000000'),                toDOM: SPAN_TODOM },
  lineHeight:     { attrs: markAttrs(DEFAULT_LINE_HEIGHT),      toDOM: SPAN_TODOM },
  letterSpacing:  { attrs: markAttrs(DEFAULT_LETTER_SPACING),   toDOM: SPAN_TODOM },
  // 'none' | 'underline' | 'strike' | 'underline-strike'
  textDecoration: { attrs: markAttrs('none'),                   toDOM: SPAN_TODOM },
  // 'none' | 'upper' | 'lower' | 'title' | 'small-caps' (renamed from textTransform)
  textCase:       { attrs: markAttrs('none'),                   toDOM: SPAN_TODOM },

  // Decoration sub-marks ------------------------------------------------------
  // Each value defaults to null meaning "no override, inherit from textDecoration".
  // 'solid' | 'wavy' | 'dotted' | 'dashed' | null
  textDecorationStyle:     { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // px
  textDecorationOffset:    { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // px
  textDecorationThickness: { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // RGBA | null
  textDecorationColor:     { attrs: markAttrs(null), toDOM: SPAN_TODOM },
  // boolean | null
  textDecorationSkipInk:   { attrs: markAttrs(null), toDOM: SPAN_TODOM },

  // Link --------------------------------------------------------------------
  // { type: 'url' | 'node'; value: string } | null
  hyperlink:      { attrs: markAttrs(null), toDOM: SPAN_TODOM },
};

export const textSchema = new Schema({ nodes: baseNodes, marks });
