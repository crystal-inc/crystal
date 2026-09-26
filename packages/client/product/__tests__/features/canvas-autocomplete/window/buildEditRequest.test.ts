import { describe, expect, it } from 'vitest';
import { documentEquals, parse } from '@repo/crystal-format';
import { rowDocument } from '../_fixtures';
import { buildEditRequest, CURSOR_MARKER } from '@/features/canvas-autocomplete/window/buildEditRequest';
import { composeEditText, extractFencedRegion } from '@/features/canvas-autocomplete/window/composeCandidateText';

describe('buildEditRequest', () => {
  it('uses the focus parent with all siblings as the region and places the cursor after the edited node', () => {
    const request = buildEditRequest(rowDocument(), { pageId: 'p1', focusIds: ['a'], editHistory: ['D'], cursorAfterId: 'a', maxChars: 100_000 })!;
    expect(request.region).toContain('<Frame id="f1"');
    expect(request.region).toContain('</Frame>');
    const cursorAt = request.region.indexOf(CURSOR_MARKER);
    expect(cursorAt).toBeGreaterThan(request.region.indexOf('id="a"'));
    expect(cursorAt).toBeLessThan(request.region.indexOf('id="b"'));
    expect(request.prompt).toBe(request.window.text);
    expect(request.window.printed.slice(request.regionSpan.start, request.regionSpan.end)).toBe(request.region.replace(CURSOR_MARKER, ''));
  });

  it('substitutes the fenced reply for the region and parses', () => {
    const request = buildEditRequest(rowDocument(), { pageId: 'p1', focusIds: ['a'], editHistory: [], cursorAfterId: 'a', maxChars: 100_000 })!;
    const rewritten = request.region.replace(CURSOR_MARKER, '').replaceAll('radius={8}', 'radius={12}');
    const text = composeEditText(request, '```\n' + rewritten + '```\n');
    const parsed = parse(text, { mode: 'lenient' });
    expect(parsed.doc.nodes.get('b')?.attrs.radius).toBe(12);
    expect(parsed.doc.nodes.get('loose')).toBeDefined();
  });

  it('spans a collapsed sibling together with its children comment, so an unchanged reply round-trips', () => {
    // A zero budget keeps only the focus: `f1` prints as one collapsed line with a trailing comment
    // the re-parsed window document no longer carries.
    const request = buildEditRequest(rowDocument(), { pageId: 'p1', focusIds: ['loose'], editHistory: [], cursorAfterId: 'loose', maxChars: 0 })!;
    expect(request.window.collapsedIds.has('f1')).toBe(true);
    const region = request.region.replace(CURSOR_MARKER, '');
    expect(region).toContain('{/* 3 children */}');
    expect(request.window.printed.slice(request.regionSpan.start, request.regionSpan.end)).toBe(region);
    const reparsed = parse(composeEditText(request, region), { mode: 'strict' });
    expect(reparsed.ok).toBe(true);
    expect(documentEquals(reparsed.doc, request.window.doc)).toBe(true);
  });

  it('extractFencedRegion returns the inner block or the whole text', () => {
    expect(extractFencedRegion('```crystal\nX\n```')).toBe('X\n');
    expect(extractFencedRegion('X\n')).toBe('X\n');
  });
});
