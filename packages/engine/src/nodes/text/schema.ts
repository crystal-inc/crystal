import { Schema } from 'prosemirror-model';

const baseNodes = {
  doc: { content: 'block+' },
  paragraph: {
    group: 'block',
    content: 'inline*',
    attrs: {
      textAlign: { default: 'left' as const },
      paragraphSpacing: { default: 0 },
    },
    toDOM: () => ['p', 0] as const,
    parseDOM: [{ tag: 'p' }],
  },
  text: { group: 'inline' },
};

export const textSchema = new Schema({ nodes: baseNodes });
