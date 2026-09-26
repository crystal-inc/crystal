import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentEquals, parse } from '@repo/crystal-format';
import { documentWithFocusArb } from './_arbitraries';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { buildEditRequest, CURSOR_MARKER } from '@/features/canvas-autocomplete/window/buildEditRequest';
import { composeEditText, composeInsertText } from '@/features/canvas-autocomplete/window/composeCandidateText';

it.prop([documentWithFocusArb])('prompt + suffix is the window text; an empty completion re-parses to the window document', ([doc, focus]) => {
  const request = buildInsertRequest(doc, { pageId: 'p1', focusIds: [focus], maxChars: 1_000_000 })!;
  expect(request.prompt + request.suffix).toBe(request.window.text);
  const reparsed = parse(composeInsertText(request, ''), { mode: 'strict' });
  expect(reparsed.ok).toBe(true);
  expect(documentEquals(reparsed.doc, request.window.doc)).toBe(true);
});

it.prop([documentWithFocusArb])('returning the region unchanged re-parses to the window document', ([doc, focus]) => {
  const request = buildEditRequest(doc, { pageId: 'p1', focusIds: [focus], editHistory: [], cursorAfterId: focus, maxChars: 1_000_000 })!;
  const reparsed = parse(composeEditText(request, request.region.replace(CURSOR_MARKER, '')), { mode: 'strict' });
  expect(reparsed.ok).toBe(true);
  expect(documentEquals(reparsed.doc, request.window.doc)).toBe(true);
});
