import { describe, expect, it } from 'vitest';
import { withNode } from '@repo/crystal-format';
import { rowDocument } from '../_fixtures';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { composeInsertText } from '@/features/canvas-autocomplete/window/composeCandidateText';
import { validateCompletion } from '@/features/canvas-autocomplete/validation/validateCompletion';
import { canonicalPatchKey } from '@/features/canvas-autocomplete/voting/canonicalPatchKey';

const verdictFor = (completion: string) => {
  const base = rowDocument();
  const middle = base.nodes.get('b')!;
  const doc = withNode(base, { ...middle, attrs: { ...middle.attrs, x: 130 } });
  const request = buildInsertRequest(doc, {
    pageId: 'p1',
    focusIds: ['c'],
    maxChars: 100_000,
  })!;
  const verdict = validateCompletion({
    shape: 'insert',
    window: request.window,
    candidateText: composeInsertText(request, completion),
    authored: new Set(),
    parentId: request.parentId,
    afterId: request.afterId,
    beforeId: request.beforeId,
  });
  if (verdict.kind !== 'patch') throw new Error(verdict.reason);
  return verdict;
};

describe('canonicalPatchKey', () => {
  it('ignores generated ids and sub-unit geometry differences', () => {
    const a = verdictFor(
      '    <Rect id="d" name="Card" x={360} y={0} w={100} h={80} />\n',
    );
    const b = verdictFor(
      '    <Rect id="zz" name="Card" x={360.4} y={0} w={99.6} h={80} />\n',
    );
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));
  });
  it('separates a different position or attribute', () => {
    const a = verdictFor(
      '    <Rect id="d" name="Card" x={360} y={0} w={100} h={80} />\n',
    );
    const b = verdictFor(
      '    <Rect id="d" name="Card" x={480} y={0} w={100} h={80} />\n',
    );
    const c = verdictFor(
      '    <Rect id="d" name="Card" x={360} y={0} w={100} h={80} radius={8} />\n',
    );
    expect(canonicalPatchKey(a)).not.toBe(canonicalPatchKey(b));
    expect(canonicalPatchKey(a)).not.toBe(canonicalPatchKey(c));
  });
  it('is stable across repeated calls', () => {
    const a = verdictFor(
      '    <Rect id="d" name="Card" x={360} y={0} w={100} h={80} />\n',
    );
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(a));
  });
});
