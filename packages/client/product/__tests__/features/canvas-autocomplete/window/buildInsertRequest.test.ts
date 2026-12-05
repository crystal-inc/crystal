import { describe, expect, it } from 'vitest';
import { parse, print, withNode } from '@repo/crystal-format';
import { node, rowDocument } from '../_fixtures';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { composeInsertText } from '@/features/canvas-autocomplete/window/composeCandidateText';

describe('buildInsertRequest', () => {
  it('preserves the suffix and inserts the new sibling under the selected child’s parent', () => {
    const request = buildInsertRequest(rowDocument(), {
      pageId: 'p1',
      focusIds: ['b'],
      maxChars: 100_000,
    })!;
    expect(request.parentId).toBe('f1');
    expect(
      request.prompt
        .trimEnd()
        .endsWith(
          '<Rect id="b" name="b" x={120} y={0} w={100} h={80} radius={8} />',
        ),
    ).toBe(true);
    expect(
      request.suffix
        .trimStart()
        .startsWith(
          '<Rect id="c" name="c" x={240} y={0} w={100} h={80} radius={8} />',
        ),
    ).toBe(true);
    expect(request.prompt + request.suffix).toBe(request.window.text);

    const text = composeInsertText(
      request,
      '    <Rect id="d" name="d" x={360} y={0} w={100} h={80} radius={8} />\n',
    );
    const parsed = parse(text, { mode: 'lenient' });
    expect(parsed.doc.nodes.get('d')?.parentId).toBe('f1');
  });

  it('finds first, last and root edit sites and abstains from invalid focus', () => {
    const doc = rowDocument();
    const first = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['a'],
      maxChars: 100_000,
    })!;
    const last = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['c'],
      maxChars: 100_000,
    })!;
    expect(first.prompt).not.toBe(last.prompt);
    expect(first.suffix).toContain('id="b"');
    expect(last.suffix).not.toContain('id="b"');
    expect(
      buildInsertRequest(doc, {
        pageId: 'p1',
        focusIds: ['a', 'loose'],
        maxChars: 100_000,
      }),
    ).toBeNull();

    expect(last.prompt.trimEnd().endsWith('radius={8} />')).toBe(true);
    const root = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['loose'],
      maxChars: 100_000,
    })!;
    expect(root.parentId).toBeNull();
    expect(root.suffix.trimStart().startsWith('</Page>')).toBe(true);

    expect(
      buildInsertRequest(doc, {
        pageId: 'p1',
        focusIds: ['nope'],
        maxChars: 100_000,
      }),
    ).toBeNull();
  });

  it('uses the canonical full design.crystal, including other pages, when it fits', () => {
    const base = rowDocument();
    const doc = withNode(
      { ...base, pages: [...base.pages, { id: 'lib', name: 'Library' }] },
      node(
        'library-card',
        'frame',
        null,
        { x: 0, y: 0, w: 100, h: 80 },
        {},
        'lib',
      ),
    );
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: ['b'],
      maxChars: 100_000,
    })!;
    expect(request.window.printed).toBe(print(doc));
    expect(request.window.includedIds.has('library-card')).toBe(true);
  });


});
