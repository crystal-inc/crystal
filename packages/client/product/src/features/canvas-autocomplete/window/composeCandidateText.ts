import { CURSOR_MARKER, type EditRequest } from './buildEditRequest';
import type { InsertRequest } from './buildInsertRequest';
import { unescapeMarkers } from './markers';

export function composeInsertText(
  request: InsertRequest,
  completion: string,
): string {
  return unescapeMarkers(request.prompt + completion + request.suffix);
}

/** The edit endpoint answers with the rewritten region in a fenced block; a bare reply is taken whole. */
export function extractFencedRegion(text: string): string {
  const match = /```[a-zA-Z]*\n([\s\S]*?)```/.exec(text);
  return match ? match[1]! : text;
}

export function composeEditText(
  request: EditRequest,
  completion: string,
): string {
  // Strip the literal cursor BEFORE unescaping: a user's own `<|cursor|>` travelled escaped and
  // must come back as text, not be mistaken for the marker.
  const region = unescapeMarkers(
    extractFencedRegion(completion).replaceAll(CURSOR_MARKER, ''),
  );
  return (
    request.window.printed.slice(0, request.regionSpan.start) +
    region +
    request.window.printed.slice(request.regionSpan.end)
  );
}
