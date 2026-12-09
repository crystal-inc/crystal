import { describe, expect, it } from 'vitest';
import { diff } from '../../src/diff/diff';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { documentEquals, emptyDocument } from '../../src/model/document';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';
import { emptyDocument as blank, withNode } from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';
import { readWindow } from '../../src/window/window';

const TEXT = `<Crystal version="1" baseFontSize={16}>
  <Page id="p1" name="Page 1" />
  <Page id="lib" name="Library components" role="library" />
</Crystal>
`;

describe('a page role in .crystal', () => {
  it('round-trips a library page and carries its role on a page add', () => {
    const parsed = parse(TEXT, { mode: 'strict' });
    expect(parsed.ok).toBe(true);
    expect(parsed.doc.pages).toEqual([
      { id: 'p1', name: 'Page 1' },
      { id: 'lib', name: 'Library components', role: 'library' },
    ]);
    expect(print(parsed.doc)).toBe(TEXT);
    const empty = emptyDocument();
    const patch = diff(empty, parsed.doc);
    expect(patch).toContainEqual(
      expect.objectContaining({
        op: 'page',
        action: 'add',
        id: 'lib',
        role: 'library',
      }),
    );
    expect(documentEquals(applyPatchToModel(empty, patch), parsed.doc)).toBe(
      true,
    );
  });

  it('reads a role it does not know as an ordinary page, as a newer file may carry one', () => {
    const text = TEXT.replace('role="library"', 'role="hidden"');
    for (const mode of ['strict', 'lenient'] as const) {
      const parsed = parse(text, { mode });
      expect(parsed.ok).toBe(true);
      expect(parsed.doc.pages[1]).toEqual({
        id: 'lib',
        name: 'Library components',
      });
      expect(parsed.diagnostics).toEqual([]);
    }
  });

  it('shows an agent the library page as its components alone, and reads that back as the same page', () => {
    const parsed = parse(TEXT, { mode: 'strict' });
    const agentText = print(parsed.doc, { inlineReferences: true });

    expect(agentText).toContain('<Components id="lib" />');
    expect(agentText).not.toMatch(/role=|Library components|<Page id="lib"/);
    // Files keep the page.
    expect(print(parsed.doc)).toContain('role="library"');
    const reread = parse(agentText, { mode: 'strict' });
    expect(reread.ok).toBe(true);
    expect(documentEquals(reread.doc, parsed.doc)).toBe(true);
  });

  it("brings an instance's library component into a window as a component set, with no page around it", () => {
    const frame = (
      id: string,
      pageId: string,
      parentId: string | null,
      extra: Record<string, unknown> = {},
    ): CrystalNode => ({
      id,
      type: 'frame',
      pageId,
      parentId,
      attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
      text: null,
    });
    let doc: CrystalDocument = {
      ...blank(),
      pages: [
        { id: 'home', name: 'Home' },
        { id: 'lib', name: 'Library components', role: 'library' },
      ],
    };
    doc = withNode(
      doc,
      frame('card', 'home', null, { of: 'btnV', ofSet: 'btnSet' }),
    );
    doc = withNode(
      doc,
      frame('btnSet', 'lib', null, { axes: [], defaultVariant: 'btnV' }),
    );
    doc = withNode(doc, frame('btnV', 'lib', 'btnSet', { variant: {} }));

    const { text, includedIds } = readWindow(doc, {
      pageId: 'home',
      focusIds: ['card'],
      maxChars: 10_000,
    });

    expect(includedIds.has('btnSet')).toBe(true);
    expect(text).toMatch(/<Components id="lib">\n\s+<ComponentSet id="btnSet"/);
    expect(text).not.toMatch(/role=|Library components|<Page id="lib"/);
  });
});
