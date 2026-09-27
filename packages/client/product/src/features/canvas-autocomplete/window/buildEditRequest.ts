import { childrenOf, parentKey, type CrystalDocument } from '@repo/crystal-format';
import { escapeMarkers } from './markers';
import { subtreeSpan, windowView, type WindowView } from './windowDocument';

export const CURSOR_MARKER = '<|cursor|>';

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
}

export function buildEditRequest(
  doc: CrystalDocument,
  options: {
    pageId: string;
    focusIds: readonly string[];
    editHistory: readonly string[];
    cursorAfterId: string;
    maxChars: number;
  },
): EditRequest | null {
  const focus = options.focusIds.map((id) => doc.nodes.get(id)).find((n) => n !== undefined);
  if (!focus || focus.pageId !== options.pageId) return null;
  const window = windowView(doc, options);
  // The region is the parent's whole block; at the page root it is every root of the page.
  const regionIds =
    focus.parentId === null ? childrenOf(window.doc, parentKey(focus.pageId, null)) : [focus.parentId];
  const spans = regionIds
    .map((id) => subtreeSpan(window, id))
    .filter((s): s is { start: number; end: number } => s !== null);
  if (spans.length === 0) return null;
  const regionSpan = {
    start: Math.min(...spans.map((s) => s.start)),
    end: Math.max(...spans.map((s) => s.end)),
  };
  const cursorSpan = subtreeSpan(window, options.cursorAfterId) ?? spans[spans.length - 1]!;
  const cursorAt = Math.min(Math.max(cursorSpan.end, regionSpan.start), regionSpan.end) - regionSpan.start;
  const raw = window.printed.slice(regionSpan.start, regionSpan.end);
  return {
    shape: 'edit',
    prompt: window.text,
    region: escapeMarkers(raw.slice(0, cursorAt)) + CURSOR_MARKER + escapeMarkers(raw.slice(cursorAt)),
    regionSpan,
    editHistory: options.editHistory.map(escapeMarkers),
    window,
    parentId: focus.parentId,
    pageId: focus.pageId,
    focusIds: options.focusIds,
  };
}
