import { describe, expect, it } from 'vitest';
import {
  childrenOf,
  documentEquals,
  parentKey,
  parse,
  withNode,
} from '@repo/crystal-format';
import { node, rowDocument } from '../_fixtures';
import {
  buildEditRequest,
  CURSOR_MARKER,
} from '@/features/canvas-autocomplete/window/buildEditRequest';
import {
  composeEditText,
  extractFencedRegion,
} from '@/features/canvas-autocomplete/window/composeCandidateText';

describe('buildEditRequest', () => {
  it('round-trips the focus region, cursor and either reply wrapper', () => {
    const request = buildEditRequest(rowDocument(), {
      pageId: 'p1',
      focusIds: ['a'],
      editHistory: ['D'],
      cursorAfterId: 'a',
      maxChars: 100_000,
    })!;
    expect(request.region).toContain('<Frame id="f1"');
    expect(request.region).toContain('</Frame>');
    const cursorAt = request.region.indexOf(CURSOR_MARKER);
    expect(cursorAt).toBeGreaterThan(request.region.indexOf('id="a"'));
    expect(cursorAt).toBeLessThan(request.region.indexOf('id="b"'));
    expect(request.prompt).toBe(request.window.text);
    expect(
      request.window.printed.slice(
        request.regionSpan.start,
        request.regionSpan.end,
      ),
    ).toBe(request.region.replace(CURSOR_MARKER, ''));

    const rewritten = request.region
      .replace(CURSOR_MARKER, '')
      .replaceAll('radius={8}', 'radius={12}');
    const text = composeEditText(request, '```\n' + rewritten + '```\n');
    const parsed = parse(text, { mode: 'lenient' });
    expect(parsed.doc.nodes.get('b')?.attrs.radius).toBe(12);
    expect(parsed.doc.nodes.get('loose')).toBeDefined();

    expect(extractFencedRegion('```crystal\nX\n```')).toBe('X\n');
    expect(extractFencedRegion('X\n')).toBe('X\n');
  });

  it('bounds a large parent to complete neighbouring siblings and preserves the rest on replacement', () => {
    let doc = rowDocument();
    for (let i = 0; i < 12; i++)
      doc = withNode(
        doc,
        node(
          `card-${i}`,
          'rect',
          'f1',
          { x: 360 + i * 120, y: 0, w: 100, h: 80 },
          { radius: 8, name: 'Card '.repeat(30) },
        ),
      );
    const request = buildEditRequest(doc, {
      pageId: 'p1',
      focusIds: ['card-5'],
      editHistory: [],
      cursorAfterId: 'card-5',
      maxChars: 100_000,
    })!;
    expect(request.region.length).toBeLessThanOrEqual(1_500);
    expect(request.region).toContain('id="card-5"');
    expect(request.region).toContain('id="card-6"');
    const text = composeEditText(
      request,
      request.region.replaceAll('radius={8}', 'radius={12}'),
    );
    const parsed = parse(text, { mode: 'strict' });
    expect(parsed.ok).toBe(true);
    expect(parsed.doc.nodes.get('card-6')?.attrs.radius).toBe(12);
    expect(parsed.doc.nodes.get('a')?.attrs.radius).toBe(8);
    expect(parsed.doc.nodes.get('card-11')?.attrs.radius).toBe(8);
    expect(childrenOf(parsed.doc, parentKey('p1', 'f1'))).toEqual(
      childrenOf(doc, parentKey('p1', 'f1')),
    );
  });

  it('spans a collapsed sibling together with its children comment, so an unchanged reply round-trips', () => {
    // A zero budget keeps only the focus: `f1` prints as one collapsed line with a trailing comment
    // the re-parsed window document no longer carries.
    const request = buildEditRequest(rowDocument(), {
      pageId: 'p1',
      focusIds: ['loose'],
      editHistory: [],
      cursorAfterId: 'loose',
      maxChars: 0,
    })!;
    expect(request.window.collapsedIds.has('f1')).toBe(true);
    const region = request.region.replace(CURSOR_MARKER, '');
    expect(region).toContain('{/* 3 children */}');
    expect(
      request.window.printed.slice(
        request.regionSpan.start,
        request.regionSpan.end,
      ),
    ).toBe(region);
    const reparsed = parse(composeEditText(request, region), {
      mode: 'strict',
    });
    expect(reparsed.ok).toBe(true);
    expect(documentEquals(reparsed.doc, request.window.doc)).toBe(true);
  });

  it('keeps a user name that spells the cursor marker when the reply echoes the region', () => {
    const name = 'card <|cursor|> and <| here';
    const doc = withNode(
      rowDocument(),
      node(
        'b',
        'rect',
        'f1',
        { x: 120, y: 0, w: 100, h: 80 },
        { radius: 8, name },
      ),
      1,
    );
    const request = buildEditRequest(doc, {
      pageId: 'p1',
      focusIds: ['a'],
      editHistory: [],
      cursorAfterId: 'a',
      maxChars: 100_000,
    })!;
    // Only the one real marker is literal; the user's copy travels escaped.
    expect(request.region.split(CURSOR_MARKER)).toHaveLength(2);
    for (const reply of [request.region, '```\n' + request.region + '```\n']) {
      const text = composeEditText(request, reply);
      expect(text).toBe(request.window.printed);
      expect(
        parse(text, { mode: 'strict' }).doc.nodes.get('b')?.attrs.name,
      ).toBe(name);
    }
  });
});
