import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { textSchema } from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { isFragmentEmpty } from '../../../src/nodes/text/predicates';

function fragmentFromJSON(json: unknown): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const node = textSchema.nodeFromJSON(json);
  prosemirrorJSONToYXmlFragment(textSchema, node.toJSON(), fragment);
  return fragment;
}

describe('isFragmentEmpty', () => {
  it('true for an empty paragraph', () => {
    const fragment = fragmentFromJSON({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
        },
      ],
    });
    expect(isFragmentEmpty(fragment)).toBe(true);
  });

  it('true for whitespace-only text', () => {
    const fragment = fragmentFromJSON({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
          content: [{ type: 'text', text: '   \t  \n  ' }],
        },
      ],
    });
    expect(isFragmentEmpty(fragment)).toBe(true);
  });

  it('false for a paragraph containing real text', () => {
    const fragment = fragmentFromJSON({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
          content: [{ type: 'text', text: 'Hello' }],
        },
      ],
    });
    expect(isFragmentEmpty(fragment)).toBe(false);
  });
});
