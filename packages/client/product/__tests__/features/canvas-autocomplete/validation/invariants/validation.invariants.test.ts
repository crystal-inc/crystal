import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { childrenOf, parentKey } from '@repo/crystal-format';
import { documentWithFocusArb } from '../../window/invariants/_arbitraries';
import { junkTextArb } from './_arbitraries';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { composeInsertText } from '@/features/canvas-autocomplete/window/composeCandidateText';
import { validateCompletion } from '@/features/canvas-autocomplete/validation/validateCompletion';

it.prop([documentWithFocusArb, junkTextArb])(
  'validation never throws and never returns a patch that touches an unknown node or leaves the hole',
  ([doc, focus], junk) => {
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: [focus],
      maxChars: 1_000_000,
    })!;
    const verdict = validateCompletion({
      shape: 'insert',
      window: request.window,
      candidateText: composeInsertText(request, junk),
      authored: new Set(),
    });
    if (verdict.kind === 'rejected') return;
    const known = (id: string): boolean =>
      request.window.includedIds.has(id) || verdict.addedIds.includes(id);
    const topKeys = new Set<string>();
    for (const op of verdict.patch) {
      expect(['add', 'set']).toContain(op.op);
      if (op.op === 'set') expect(known(op.id)).toBe(true);
      if (op.op !== 'add') continue;
      if (op.node.parentId !== null) expect(known(op.node.parentId)).toBe(true);
      if (
        op.node.parentId === null ||
        !verdict.addedIds.includes(op.node.parentId)
      )
        topKeys.add(parentKey(op.node.pageId, op.node.parentId));
    }
    // Top-level adds share one sibling list and sit after every sibling the window already had.
    expect(topKeys.size).toBeLessThanOrEqual(1);
    for (const key of topKeys) {
      const order = childrenOf(verdict.candidateDoc, key);
      const firstAdd = order.findIndex((id) => verdict.addedIds.includes(id));
      expect(
        order.slice(firstAdd).every((id) => verdict.addedIds.includes(id)),
      ).toBe(true);
    }
  },
);

it.prop([documentWithFocusArb])(
  'an empty completion is nothing-left, never a patch',
  ([doc, focus]) => {
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: [focus],
      maxChars: 1_000_000,
    })!;
    expect(
      validateCompletion({
        shape: 'insert',
        window: request.window,
        candidateText: composeInsertText(request, ''),
        authored: new Set(),
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'nothing-left' });
  },
);
