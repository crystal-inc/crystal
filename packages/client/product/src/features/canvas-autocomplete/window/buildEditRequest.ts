import {
  childrenOf,
  parentKey,
  type CrystalAttrValue,
  type CrystalDocument,
} from '@repo/crystal-format';
import { escapeMarkers } from './markers';
import { subtreeSpan, windowView, type WindowView } from './windowDocument';

export const CURSOR_MARKER = '<|cursor|>';
/** Keep the rewritten region comfortably inside the provider's 1024-token output budget. */
export const MAX_EDIT_REGION_CHARS = 1_500;

export interface EditIntent {
  readonly nodeId: string;
  readonly attr: string;
  readonly before: CrystalAttrValue | undefined;
  readonly after: CrystalAttrValue | undefined;
}

export interface EditRequest {
  readonly shape: 'edit';
  readonly prompt: string;
  readonly region: string;
  /** Span of the region inside `window.printed`. */
  readonly regionSpan: { start: number; end: number };
  readonly editHistory: readonly string[];
  readonly window: WindowView;
  readonly parentId: string | null;
  readonly pageId: string;
  readonly focusIds: readonly string[];
  readonly intent?: EditIntent;
}

export function buildEditRequest(
  doc: CrystalDocument,
  options: {
    pageId: string;
    focusIds: readonly string[];
    editHistory: readonly string[];
    cursorAfterId: string;
    maxChars: number;
    intent?: EditIntent;
  },
): EditRequest | null {
  const focus = options.focusIds
    .map((id) => doc.nodes.get(id))
    .find((n) => n !== undefined);
  if (!focus || focus.pageId !== options.pageId) return null;
  const window = windowView(doc, options);
  // Small parents round-trip whole; large parents expose only complete neighbouring siblings.
  const regionIds =
    focus.parentId === null
      ? childrenOf(window.doc, parentKey(focus.pageId, null))
      : [focus.parentId];
  const spans = regionIds
    .map((id) => subtreeSpan(window, id))
    .filter((s): s is { start: number; end: number } => s !== null);
  if (spans.length === 0) return null;
  let regionSpan = {
    start: Math.min(...spans.map((s) => s.start)),
    end: Math.max(...spans.map((s) => s.end)),
  };
  const cursorSpan = subtreeSpan(window, options.cursorAfterId);
  if (!cursorSpan) return null;
  const fits = (span: { start: number; end: number }): boolean =>
    escapeMarkers(window.printed.slice(span.start, span.end)).length +
      CURSOR_MARKER.length <=
    MAX_EDIT_REGION_CHARS;
  if (!fits(regionSpan)) {
    const siblings = childrenOf(
      window.doc,
      parentKey(focus.pageId, focus.parentId),
    );
    const cursorIndex = siblings.indexOf(options.cursorAfterId);
    if (cursorIndex < 0 || !fits(cursorSpan)) return null;
    regionSpan = cursorSpan;
    for (const ids of [
      siblings.slice(cursorIndex + 1),
      siblings.slice(0, cursorIndex).reverse(),
    ]) {
      for (const id of ids) {
        const span = subtreeSpan(window, id);
        if (!span) break;
        const expanded = {
          start: Math.min(regionSpan.start, span.start),
          end: Math.max(regionSpan.end, span.end),
        };
        if (!fits(expanded)) break;
        regionSpan = expanded;
      }
    }
  }
  const cursorAt =
    Math.min(Math.max(cursorSpan.end, regionSpan.start), regionSpan.end) -
    regionSpan.start;
  const raw = window.printed.slice(regionSpan.start, regionSpan.end);
  return {
    shape: 'edit',
    prompt: window.text,
    region:
      escapeMarkers(raw.slice(0, cursorAt)) +
      CURSOR_MARKER +
      escapeMarkers(raw.slice(cursorAt)),
    regionSpan,
    editHistory: options.editHistory.map(escapeMarkers),
    window,
    parentId: focus.parentId,
    pageId: focus.pageId,
    focusIds: options.focusIds,
    intent: options.intent,
  };
}
