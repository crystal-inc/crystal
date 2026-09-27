import { describe, expect, it } from 'vitest';
import { parse } from '@repo/crystal-format';
import { rowDocument } from '../_fixtures';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { composeInsertText } from '@/features/canvas-autocomplete/window/composeCandidateText';

describe('buildInsertRequest', () => {
  it('cuts the window right after the last child of the focus parent', () => {
    const request = buildInsertRequest(rowDocument(), { pageId: 'p1', focusIds: ['b'], maxChars: 100_000 })!;
    expect(request.parentId).toBe('f1');
    expect(request.prompt.trimEnd().endsWith('<Rect id="c" name="c" x={240} y={0} w={100} h={80} radius={8} />')).toBe(true);
    expect(request.suffix.trimStart().startsWith('</Frame>')).toBe(true);
    expect(request.prompt + request.suffix).toBe(request.window.text);
  });

  it('cuts after the focus itself when it is the last child, and after the last root for a root focus', () => {
    const last = buildInsertRequest(rowDocument(), { pageId: 'p1', focusIds: ['c'], maxChars: 100_000 })!;
    expect(last.prompt.trimEnd().endsWith('radius={8} />')).toBe(true);
    const root = buildInsertRequest(rowDocument(), { pageId: 'p1', focusIds: ['loose'], maxChars: 100_000 })!;
    expect(root.parentId).toBeNull();
    expect(root.suffix.trimStart().startsWith('</Page>')).toBe(true);
  });

  it('composes prompt + completion + suffix into a parsable document with the new sibling under the parent', () => {
    const request = buildInsertRequest(rowDocument(), { pageId: 'p1', focusIds: ['b'], maxChars: 100_000 })!;
    const text = composeInsertText(request, '    <Rect id="d" name="d" x={360} y={0} w={100} h={80} radius={8} />\n');
    const parsed = parse(text, { mode: 'lenient' });
    expect(parsed.doc.nodes.get('d')?.parentId).toBe('f1');
  });

  it('returns null when no focus node is on the page', () => {
    expect(buildInsertRequest(rowDocument(), { pageId: 'p1', focusIds: ['nope'], maxChars: 100_000 })).toBeNull();
  });
});
