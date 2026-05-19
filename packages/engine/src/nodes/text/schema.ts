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

const marks = {
  fontSize:       { attrs: markAttrs(16) },
  fontFamily:     { attrs: markAttrs('Inter') },
  fontWeight:     { attrs: markAttrs(400) },
  color:          { attrs: markAttrs('#000000') },
  lineHeight:     { attrs: markAttrs('auto') },
  letterSpacing:  { attrs: markAttrs(0) },
  textDecoration: { attrs: markAttrs('none') },
  textTransform:  { attrs: markAttrs('none') },
};

export const textSchema = new Schema({ nodes: baseNodes, marks });
