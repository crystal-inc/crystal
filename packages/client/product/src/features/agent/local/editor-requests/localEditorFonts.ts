import { getAllRegistered, getRegisteredAllSubsets } from '@repo/renderer';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';
import type { FontResourceSource, LocalEditorFontFace } from './sceneFonts';

export {
  collectSceneFonts,
  collectUsedSceneFonts,
  measurableFaces,
  substitutedTextIds,
} from './sceneFonts';
export type {
  FontResourceSource,
  LocalEditorFontFace,
  SceneFonts,
} from './sceneFonts';

const asFace = (
  font: ReturnType<typeof getAllRegistered>[number],
): LocalEditorFontFace => ({
  family: font.family,
  weight: font.weight,
  italic: font.italic,
  // A view over the registry's own buffer; consumers copy what they keep.
  bytes: new Uint8Array(font.buffer),
  get resourceBytes() {
    return font.resourceBytes;
  },
  prepareResourceBytes: font.prepareResourceBytes,
  hash: font.hash,
  bundled: font.bundled,
  unicodeRanges: font.unicodeRanges,
  ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
  ...(font.isFallback ? { isFallback: true } : {}),
});

/** The editor's font residency: the same loader and registry the canvas uses. */
export const editorFontResourceSource: FontResourceSource = {
  ensureResident: (usages, signal) =>
    editorPreviewFontSource.ensureResident(
      usages,
      signal ? { signal } : undefined,
    ),
  faces(family, weight, italic) {
    return getRegisteredAllSubsets(family, weight, italic)
      .map(asFace)
      .sort((left, right) =>
        (left.subsetTag ?? '').localeCompare(right.subsetTag ?? ''),
      );
  },
  fallbacks: () =>
    getAllRegistered()
      .filter((font) => font.isFallback)
      .map(asFace),
};
