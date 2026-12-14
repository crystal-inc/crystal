import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  documentEquals,
  emptyDocument,
  withNode,
} from '../../../src/model/document';
import type {
  CrystalAttrValue,
  CrystalDocument,
  CrystalTextDoc,
} from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { canonicalizeTextDoc } from '../../../src/text/richText';
import { PROPERTY_TIMEOUT_MS } from './_arbitraries';

// Few values, so paragraphs often share one and the view states it on the Text.
const spacingArb = fc.constantFrom(0, 0, 8, 12, 12, 12.5);

const paragraphArb = fc.record({
  paragraphSpacing: spacingArb,
  text: fc.oneof(fc.constant(''), fc.string({ minLength: 1, maxLength: 4 })),
  align: fc.constantFrom('left', 'center'),
});

const paragraphJson = (p: {
  paragraphSpacing: number;
  text: string;
  align: string;
}) => ({
  type: 'paragraph',
  attrs: { paragraphSpacing: p.paragraphSpacing, textAlign: p.align },
  ...(p.text ? { content: [{ type: 'text', text: p.text }] } : {}),
});

// Paragraphs, alone or as list items (one or two paragraphs each).
const blockArb = fc.oneof(
  { weight: 3, arbitrary: paragraphArb.map(paragraphJson) },
  {
    weight: 1,
    arbitrary: fc
      .array(fc.array(paragraphArb, { minLength: 1, maxLength: 2 }), {
        minLength: 1,
        maxLength: 2,
      })
      .map((items) => ({
        type: 'bullet_list',
        attrs: { bulletStyle: 'dot' },
        content: items.map((paragraphs) => ({
          type: 'list_item',
          attrs: { listStyle: null, listSpacing: 0 },
          content: paragraphs.map(paragraphJson),
        })),
      })),
  },
);

const textArb: fc.Arbitrary<CrystalTextDoc> = fc
  .array(blockArb, { minLength: 1, maxLength: 4 })
  .map((content) => canonicalizeTextDoc({ type: 'doc', content }));

const bindArb = fc.oneof(
  { weight: 4, arbitrary: fc.constant(undefined) },
  {
    weight: 1,
    arbitrary: fc.constant({
      'text:paragraphSpacing': { source: '{space.para}' },
    }),
  },
);

const documentArb = fc
  .array(fc.tuple(textArb, bindArb), { minLength: 1, maxLength: 3 })
  .map((texts) => {
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p', name: 'P' }],
    };
    texts.forEach(([text, bind], index) => {
      doc = withNode(doc, {
        id: `t${index}`,
        type: 'text',
        pageId: 'p',
        parentId: null,
        attrs: {
          name: 'Text',
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          ...(bind === undefined ? {} : { bind: bind as CrystalAttrValue }),
        },
        text,
      });
    });
    return doc;
  });

// P1: stating the spacing once on the Text loses nothing: the view reads back exactly.
it.prop([documentArb], { numRuns: 300 })(
  'parse(print(doc, { agentSyntax }), { dialect: "agent" }) is doc for any paragraph spacing',
  (doc) => {
    for (const inlineReferences of [false, true]) {
      const text = print(doc, { agentSyntax: 'css', inlineReferences });
      const result = parse(text, { mode: 'strict', dialect: 'agent' });
      expect(result.diagnostics).toEqual([]);
      expect(documentEquals(result.doc, doc)).toBe(true);
      // P2: the print is a fixed point.
      expect(print(result.doc, { agentSyntax: 'css', inlineReferences })).toBe(
        text,
      );
    }
    // P3: the canonical print stays v1.
    expect(print(doc)).not.toContain('paragraphSpacing=');
  },
  PROPERTY_TIMEOUT_MS,
);
