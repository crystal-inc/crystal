import { describe, expect, it } from 'vitest';
import { diff } from '../../src/diff/diff';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { documentEquals, emptyDocument } from '../../src/model/document';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const TEXT = `<Crystal version="1" baseFontSize={16}>
  <Page id="p1" name="Page 1" />
  <Page id="lib" name="Library components" role="library" />
</Crystal>
`;

describe('a page role in .crystal', () => {
  it('round-trips through parse and print', () => {
    const parsed = parse(TEXT, { mode: 'strict' });
    expect(parsed.ok).toBe(true);
    expect(parsed.doc.pages).toEqual([
      { id: 'p1', name: 'Page 1' },
      { id: 'lib', name: 'Library components', role: 'library' },
    ]);
    expect(print(parsed.doc)).toBe(TEXT);
  });

  it('reads a role it does not know as an ordinary page, as a newer file may carry one', () => {
    const text = TEXT.replace('role="library"', 'role="hidden"');
    for (const mode of ['strict', 'lenient'] as const) {
      const parsed = parse(text, { mode });
      expect(parsed.ok).toBe(true);
      expect(parsed.doc.pages[1]).toEqual({ id: 'lib', name: 'Library components' });
      expect(parsed.diagnostics).toEqual([]);
    }
  });

  it('carries the role on a page add', () => {
    const target = parse(TEXT, { mode: 'strict' }).doc;
    const patch = diff(emptyDocument(), target);
    expect(patch).toContainEqual(expect.objectContaining({ op: 'page', action: 'add', id: 'lib', role: 'library' }));
    expect(documentEquals(applyPatchToModel(emptyDocument(), patch), target)).toBe(true);
  });
});
