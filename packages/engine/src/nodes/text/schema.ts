import { Schema, type NodeSpec } from 'prosemirror-model';
import { bulletList, orderedList, listItem } from 'prosemirror-schema-list';

const baseNodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: {
    group: 'block',
    content: 'inline*',
    attrs: {
      textAlign: { default: 'left' },
      paragraphSpacing: { default: 0 },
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
  },
};

const markAttrs = (defaultValue: unknown) => ({
  value: { default: defaultValue },
  variableRef: { default: null as string | null },
});

// PixiJS renders the visible glyphs from mark.attrs.value — the PM DOM is
// structural only (transparent editable). A minimal span with a content hole
// satisfies PM's MarkViewDesc.create requirement without any visual side effect.
const SPAN_TODOM = (): readonly ['span', 0] => ['span', 0] as const;

const marks = {
  fontSize:       { attrs: markAttrs(16),          toDOM: SPAN_TODOM },
  fontFamily:     { attrs: markAttrs('Inter'),      toDOM: SPAN_TODOM },
  fontWeight:     { attrs: markAttrs(400),          toDOM: SPAN_TODOM },
  color:          { attrs: markAttrs('#000000'),    toDOM: SPAN_TODOM },
  lineHeight:     { attrs: markAttrs('auto'),       toDOM: SPAN_TODOM },
  letterSpacing:  { attrs: markAttrs(0),            toDOM: SPAN_TODOM },
  textDecoration: { attrs: markAttrs('none'),       toDOM: SPAN_TODOM },
  textTransform:  { attrs: markAttrs('none'),       toDOM: SPAN_TODOM },
};

export const textSchema = new Schema({ nodes: baseNodes, marks });
