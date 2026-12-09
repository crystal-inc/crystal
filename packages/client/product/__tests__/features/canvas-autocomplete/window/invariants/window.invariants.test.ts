import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentEquals, parse } from '@repo/crystal-format';
import { documentWithFocusArb, maxCharsArb } from './_arbitraries';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import {
  buildEditRequest,
  CURSOR_MARKER,
  MAX_EDIT_REGION_CHARS,
} from '@/features/canvas-autocomplete/window/buildEditRequest';
import {
  composeEditText,
  composeInsertText,
} from '@/features/canvas-autocomplete/window/composeCandidateText';

it.prop([documentWithFocusArb, maxCharsArb])(
  'prompt + suffix is the window text; an empty completion round-trips byte for byte',
  ([doc, focus], maxChars) => {
    const request = buildInsertRequest(doc, {
      pageId: 'p1',
      focusIds: [focus],
      maxChars,
    })!;
    expect(request.prompt + request.suffix).toBe(request.window.text);
    expect(request.window.text).not.toContain('<|');
    const text = composeInsertText(request, '');
    expect(text).toBe(request.window.printed);
    const reparsed = parse(text, { mode: 'strict' });
    expect(reparsed.ok).toBe(true);
    expect(documentEquals(reparsed.doc, request.window.doc)).toBe(true);
  },
);

it.prop([documentWithFocusArb, maxCharsArb])(
  'echoing the region, with or without the cursor, round-trips byte for byte',
  ([doc, focus], maxChars) => {
    const request = buildEditRequest(doc, {
      pageId: 'p1',
      focusIds: [focus],
      editHistory: [],
      cursorAfterId: focus,
      maxChars,
    })!;
    expect(request.region.length).toBeLessThanOrEqual(MAX_EDIT_REGION_CHARS);
    // The only literal marker in the region is the cursor itself.
    expect(request.region.split('<|')).toHaveLength(2);
    for (const reply of [
      request.region,
      request.region.replace(CURSOR_MARKER, ''),
    ]) {
      const text = composeEditText(request, reply);
      expect(text).toBe(request.window.printed);
      const reparsed = parse(text, { mode: 'strict' });
      expect(reparsed.ok).toBe(true);
      expect(documentEquals(reparsed.doc, request.window.doc)).toBe(true);
    }
  },
);
