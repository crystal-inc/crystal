import type { CrystalDocument } from '@repo/crystal-format';
import { escapeMarkers } from './markers';
import {
  focusParent,
  subtreeSpan,
  windowView,
  type WindowView,
} from './windowDocument';

export interface InsertRequest {
  readonly shape: 'insert';
  readonly prompt: string;
  readonly suffix: string;
  readonly window: WindowView;
  readonly parentId: string | null;
  readonly afterId: string;
  readonly beforeId: string | null;
  readonly pageId: string;
  readonly focusIds: readonly string[];
}

export function buildInsertRequest(
  doc: CrystalDocument,
  options: { pageId: string; focusIds: readonly string[]; maxChars: number },
): InsertRequest | null {
  const anchor = focusParent(doc, options.focusIds);
  if (!anchor || anchor.pageId !== options.pageId) return null;
  const window = windowView(doc, options);
  const span = subtreeSpan(window, anchor.afterId);
  if (!span) return null;
  return {
    shape: 'insert',
    prompt: escapeMarkers(window.printed.slice(0, span.end)),
    suffix: escapeMarkers(window.printed.slice(span.end)),
    window,
    parentId: anchor.parentId,
    afterId: anchor.afterId,
    beforeId: anchor.beforeId,
    pageId: anchor.pageId,
    focusIds: options.focusIds,
  };
}
