import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import { flattenTextDoc } from '../../../src/render-core/readback/flattenTextDoc';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { NO_WRAP_OPTS } from '../../shapes/text/_fixtures';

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
  it('gives the in-thread layout the indent render-core paints for each level', () => {
    const doc = fragmentOf([
      paragraph('Intro'),
      {
        type: 'ordered_list',
        content: [
          {
            type: 'list_item',
            content: [
              paragraph('Outer'),
              {
                type: 'bullet_list',
                content: [{ type: 'list_item', content: [paragraph('Inner')] }],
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
    // render-core `list_indent`: 0 outside a list, else 24 * (level + 1).
    const paintedIndents = flat.paragraphs.map(({ listStyle, listLevel }) =>
      listStyle === 'none' ? 0 : 24 * (listLevel + 1),
    );
    const { lines } = layoutTextDoc(doc, NO_WRAP_OPTS);

    expect(paintedIndents).toEqual([0, 24, 48]);
    expect(lines.map(({ listIndent }) => listIndent)).toEqual(paintedIndents);
  });
});
