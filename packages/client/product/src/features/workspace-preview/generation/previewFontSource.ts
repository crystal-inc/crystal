import { getAllRegistered } from '@repo/renderer';
import { fontTupleKey } from '@repo/engine/nodes';
import type { WorkspacePage } from '@repo/workspace';
import { ensureDocumentFontsResident } from '@/features/editor/core/fonts/bootstrapWebFonts';

/**
 * Where a preview bake gets its font bytes.
 *
 * One port with two operations rather than a bag of injectable lookups: making
 * a document's fonts resident is one act, and reading the bytes back is
 * another. A host that renders previews differently supplies its own.
 */
export interface PreviewFontSource {
  /** Best effort — a face that cannot be loaded falls back to a bundled one. */
  ensureResident(page: Pick<WorkspacePage, 'sceneGraph'>): Promise<void>;
  /** Bytes for a resident tuple, or `null` when it is not registered. */
  find(family: string, weight: number, italic: boolean): Uint8Array | null;
}

/**
 * The browser source, backed by the SAME residency operation the editor uses.
 *
 * Reimplementing it here would skip the IndexedDB font cache — a preview would
 * re-fetch faces already on disk — which is exactly what a second copy of a
 * loading strategy costs.
 */
export const editorPreviewFontSource: PreviewFontSource = {
  async ensureResident(page) {
    await ensureDocumentFontsResident(page);
  },
  find(family, weight, italic) {
    const key = fontTupleKey(family, weight, italic);
    const registered = getAllRegistered().find(
      (font) => fontTupleKey(font.family, font.weight, font.italic) === key,
    );
    return registered ? new Uint8Array(registered.buffer.slice(0)) : null;
  },
};
