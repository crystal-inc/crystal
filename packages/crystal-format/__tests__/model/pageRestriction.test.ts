import { describe, expect, it } from 'vitest';
import { documentEquals, pagesRendering, parse, print, restrictToPages } from '../../src';

const source = `<Crystal version="1" baseFontSize={16}>
<Page id="a" name="A">
<Instance id="i" x={0} y={0} w={10} h={10} of="v1" ofSet="set" />
</Page>
<Page id="b" name="B">
<Frame id="lone" x={0} y={0} w={10} h={10} />
</Page>
<Page id="c" name="Components">
<ComponentSet id="set" x={0} y={0} w={10} h={10} axes={{"Kind":["One"]}} defaultVariant="v1">
<Variant id="v1" x={0} y={0} w={10} h={10} variant={{"Kind":"One"}} />
</ComponentSet>
</Page>
</Crystal>
`;

describe('page restriction', () => {
  const doc = parse(source, { mode: 'lenient' }).doc;

  it('includes the pages holding the components a page renders', () => {
    expect(pagesRendering(doc, ['a'])).toEqual(['a', 'c']);
    expect(pagesRendering(doc, ['b'])).toEqual(['b']);
  });

  it('a page-scoped print parses to the same document as restricting the whole one', () => {
    const pages = pagesRendering(doc, ['a']);
    const printed = parse(print(doc, { pageIds: pages }), { mode: 'lenient' }).doc;
    expect(documentEquals(printed, restrictToPages(doc, pages))).toBe(true);
    expect(documentEquals(printed, doc)).toBe(false);
  });
});
