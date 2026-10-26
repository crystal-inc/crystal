import { getAllRegistered } from '@repo/renderer';
import { fontTupleKey } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';
import { getWorkspaceDocumentImageReader } from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { PagePreviewMainResources } from './localPagePreviewBaker';
import type { PagePreviewFontFace } from './worker/pagePreviewProtocol';
import { loadPagePreviewWasm } from './pagePreviewWasm';

/**
 * What the editor's thread answers the page preview worker with: render-core's
 * wasm, the bundled faces, the editor's own font residency (IndexedDB cache,
 * then the CDN) for the tuples a page's text uses, and the document's images.
 */
export function createPagePreviewMainResources(
  doc: WorkspaceDoc,
): PagePreviewMainResources {
  const reader = getWorkspaceDocumentImageReader(doc);
  return {
    loadWasm: loadPagePreviewWasm,
    async bundledFonts() {
      await bootstrapBundledFonts();
      // Views over the registry's own buffers: one message clones each buffer
      // once, however many slots share it.
      return getAllRegistered()
        .filter((font) => font.bundled === true)
        .map(
          (font): PagePreviewFontFace => ({
            family: font.family,
            weight: font.weight,
            italic: font.italic,
            bytes: new Uint8Array(font.buffer),
            ...(font.subsetTag === undefined
              ? {}
              : { subsetTag: font.subsetTag }),
            ...(font.isFallback ? { isFallback: true } : {}),
          }),
        );
    },
    async fonts(tuples) {
      await editorPreviewFontSource.ensureUsagesResident(
        tuples.map((tuple) => ({
          family: tuple.family,
          weight: tuple.weight,
          italic: tuple.italic,
          codepoints: [
            ...new Set(Array.from(tuple.text, (c) => c.codePointAt(0)!)),
          ],
        })),
      );
      const faces: PagePreviewFontFace[] = [];
      const seen = new Set<string>();
      for (const tuple of tuples) {
        const key = fontTupleKey(tuple.family, tuple.weight, tuple.italic);
        if (seen.has(key)) continue;
        seen.add(key);
        for (const face of editorPreviewFontSource.findAll(
          tuple.family,
          tuple.weight,
          tuple.italic,
        ))
          faces.push({
            family: tuple.family,
            weight: tuple.weight,
            italic: tuple.italic,
            bytes: face.bytes,
            ...(face.subsetTag === undefined
              ? {}
              : { subsetTag: face.subsetTag }),
          });
      }
      return faces;
    },
    image: (key) => (reader ? reader(key) : doc.loadImage(key)),
  };
}
