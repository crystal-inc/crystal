import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentWithFocusArb } from '../../window/invariants/_arbitraries';
import { junkTextArb } from './_arbitraries';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { composeInsertText } from '@/features/canvas-autocomplete/window/composeCandidateText';
import { validateCompletion } from '@/features/canvas-autocomplete/validation/validateCompletion';

it.prop([documentWithFocusArb, junkTextArb])('validation never throws and never returns a patch that touches an unknown node', ([doc, focus], junk) => {
  const request = buildInsertRequest(doc, { pageId: 'p1', focusIds: [focus], maxChars: 1_000_000 })!;
  const verdict = validateCompletion({ shape: 'insert', window: request.window, candidateText: composeInsertText(request, junk), authored: new Set() });
  if (verdict.kind === 'rejected') return;
  for (const op of verdict.patch) {
    expect(['add', 'set']).toContain(op.op);
    if (op.op === 'set') expect(request.window.includedIds.has(op.id) || verdict.addedIds.includes(op.id)).toBe(true);
  }
});

it.prop([documentWithFocusArb])('an empty completion is nothing-left, never a patch', ([doc, focus]) => {
  const request = buildInsertRequest(doc, { pageId: 'p1', focusIds: [focus], maxChars: 1_000_000 })!;
  expect(validateCompletion({ shape: 'insert', window: request.window, candidateText: composeInsertText(request, ''), authored: new Set() })).toMatchObject({ kind: 'rejected', reason: 'nothing-left' });
});
