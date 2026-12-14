import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import { flattenTextDoc } from '../../../src/render-core/readback/flattenTextDoc';

const paragraph = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

function fragmentOf(content: readonly unknown[]): Y.XmlFragment {
  const fragment = new Y.Doc().get('t', Y.XmlFragment);
  prosemirrorJSONToYXmlFragment(textSchema, { type: 'doc', content }, fragment);
  return fragment;
}

describe('flattenTextDoc list nesting', () => {
  it('encodes a top-level list item at level 0 and each nested list one level deeper', () => {
    const doc = fragmentOf([
      paragraph('Intro'),
      {
        type: 'bullet_list',
        content: [
          { type: 'list_item', content: [paragraph('Outer A')] },
          {
            type: 'list_item',
            content: [
              paragraph('Outer B'),
              {
                type: 'bullet_list',
                content: [
                  {
                    type: 'list_item',
                    content: [
                      paragraph('Inner'),
                      {
                        type: 'ordered_list',
                        content: [
                          { type: 'list_item', content: [paragraph('Deep')] },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);

    const flat = flattenTextDoc(
      {
        autoResize: 'auto-height',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        doc,
      },
      () => 1,
    );

    expect(
      flat.paragraphs.map(({ spans, listLevel }) => [
        spans.map(({ text }) => text).join(''),
        listLevel,
      ]),
    ).toEqual([
      ['Intro', 0],
      ['Outer A', 0],
      ['Outer B', 0],
      ['Inner', 1],
      ['Deep', 2],
    ]);
  });
});
