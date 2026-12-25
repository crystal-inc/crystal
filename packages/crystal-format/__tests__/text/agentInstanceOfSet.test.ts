import { describe, expect, it } from 'vitest';
import { parse } from '../../src/text/parse';

// Two icon sets. A `set` on an instance merges the written `of` over the element's own
// attributes, so the old `ofSet` rides along: the render then refused the instance with
// "variant is not a member of component set" (transcript: ii-seg-rotate, 2026-12-19).
const SETS =
  '<ComponentSet id="ico-rotation" axes={[]} defaultVariant="ico-rotation-v"><Variant id="ico-rotation-v" variant={{}} w={14} h={14}/></ComponentSet>' +
  '<ComponentSet id="ico-rotate-90" axes={[]} defaultVariant="ico-rotate-90-v"><Variant id="ico-rotate-90-v" variant={{}} w={14} h={14}/></ComponentSet>';

const source = () => {
  const parsed = parse(
    `<Crystal version="1"><Page id="p" name="Page">${SETS}<Instance id="icon" of="ico-rotation-v" ofSet="ico-rotation" w={14} h={14}/></Page></Crystal>`,
    { mode: 'strict' },
  );
  expect(parsed.diagnostics).toEqual([]);
  return parsed.doc;
};

const fragment = { pageId: 'p', parentId: null };

describe('agent Instance: ofSet follows the variant `of` names', () => {
  it('derives ofSet from the new variant when a stale ofSet is carried with it', () => {
    const parsed = parse(
      '<Instance id="icon" of="ico-rotate-90-v" ofSet="ico-rotation" w={14} h={14}/>',
      {
        mode: 'strict',
        dialect: 'agent',
        fragment,
        sourceDocuments: [source()],
      },
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.doc.nodes.get('icon')?.attrs).toMatchObject({
      of: 'ico-rotate-90-v',
      ofSet: 'ico-rotate-90',
    });
  });

  it('keeps a matching ofSet as written', () => {
    const parsed = parse(
      '<Instance id="icon" of="ico-rotate-90-v" ofSet="ico-rotate-90" w={14} h={14}/>',
      {
        mode: 'strict',
        dialect: 'agent',
        fragment,
        sourceDocuments: [source()],
      },
    );
    expect(parsed.doc.nodes.get('icon')?.attrs.ofSet).toBe('ico-rotate-90');
  });
});

// The entry an agent wrote live (pv3-sel-h, 2026-12-19): no `property`, so the engine
// later read `property.kind` of undefined and the op failed as an engine-error TypeError.
describe('agent Instance: an override without a property target', () => {
  it('is refused at parse with the canonical form, not left for the engine to throw on', () => {
    const parsed = parse(
      '<Instance id="pv3-sel-h" of="ico-rotation-v" w={14} h={14} overrides={[{"layerPath":["l0","l1","l2"],"text":"Selection colors"}]}/>',
      {
        mode: 'strict',
        dialect: 'agent',
        fragment,
        sourceDocuments: [source()],
      },
    );
    expect(parsed.ok).toBe(false);
    const refused = parsed.diagnostics.find((d) => d.attr === 'overrides');
    expect(refused?.code).toBe('invalid-attr');
    expect(refused?.message).toContain(
      '{"kind":"text-field","field":"content"}',
    );
  });
});
