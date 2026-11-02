import { getAllRegistered } from '@repo/renderer';
import type { MeasurableFontFace } from '@repo/renderer/geometry-projection';
import { fontTupleKey, scanDocFonts, scanTextNodeFonts } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';

/** One physical face the editor holds, with the content hash its registry computed. */
export interface LocalEditorFontFace {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly bytes: Uint8Array;
  /** Hex SHA-256 of `bytes`. */
  readonly hash: string;
  readonly subsetTag?: string;
  readonly isFallback?: boolean;
}

/**
 * Where an answer to the on-device agent gets its font bytes: the editor's own residency, so a
 * design is measured and drawn with the faces the canvas draws it with.
 */
export interface FontResourceSource {
  /** Best effort: makes the faces `graph`'s text uses resident (cache, then the CDN). */
  ensureResident(graph: SceneGraph, signal?: AbortSignal): Promise<void>;
  /** The resident faces of one tuple, the canonical (unsubsetted) face first. */
  faces(family: string, weight: number, italic: boolean): readonly LocalEditorFontFace[];
  /** The registry's text fallback faces. */
  fallbacks(): readonly LocalEditorFontFace[];
}

const asFace = (font: ReturnType<typeof getAllRegistered>[number]): LocalEditorFontFace => ({
  family: font.family,
  weight: font.weight,
  italic: font.italic,
  // A view over the registry's own buffer; consumers copy what they keep.
  bytes: new Uint8Array(font.buffer),
  hash: font.hash,
  ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
  ...(font.isFallback ? { isFallback: true } : {}),
});

/** The editor's font residency: the same loader and registry the canvas uses. */
export const editorFontResourceSource: FontResourceSource = {
  ensureResident: (graph, signal) =>
    editorPreviewFontSource.ensureResident(
      { sceneGraph: graph },
      signal ? { signal } : undefined,
    ),
  faces(family, weight, italic) {
    const key = fontTupleKey(family, weight, italic);
    return getAllRegistered()
      .filter((font) => fontTupleKey(font.family, font.weight, font.italic) === key)
      .map(asFace)
      .sort((left, right) =>
        (left.subsetTag ?? '').localeCompare(right.subsetTag ?? ''),
      );
  },
  fallbacks: () => getAllRegistered().filter((font) => font.isFallback).map(asFace),
};

export interface SceneFonts {
  /** One face per (family, weight, italic): what the scene's text uses, then the fallbacks. */
  readonly faces: readonly LocalEditorFontFace[];
  /** Tuples the scene's text uses that no resident face serves. */
  readonly missing: readonly { family: string; weight: number; italic: boolean }[];
}

/**
 * The faces a scene's text is laid out with, after asking the editor to make them resident. One
 * face per tuple — the canonical one when a tuple has subsets too — because a resource bundle
 * carries one face per tuple; a tuple nothing serves is reported as missing.
 */
export async function collectSceneFonts(
  graph: SceneGraph,
  source: FontResourceSource,
  signal?: AbortSignal,
): Promise<SceneFonts> {
  const used = scanDocFonts(graph);
  if (used.length > 0) {
    try {
      await source.ensureResident(graph, signal);
    } catch {
      // Best effort: whatever is resident is used, the rest reported missing.
    }
    signal?.throwIfAborted();
  }
  const byTuple = new Map<string, LocalEditorFontFace>();
  const missing: { family: string; weight: number; italic: boolean }[] = [];
  for (const font of used) {
    const face = source.faces(font.family, font.weight, font.italic)[0];
    if (face) byTuple.set(fontTupleKey(font.family, font.weight, font.italic), face);
    else missing.push({ family: font.family, weight: font.weight, italic: font.italic });
  }
  for (const fallback of source.fallbacks()) {
    const key = fontTupleKey(fallback.family, fallback.weight, fallback.italic);
    const present = byTuple.get(key);
    if (present) byTuple.set(key, { ...present, isFallback: true });
    else byTuple.set(key, fallback);
  }
  return { faces: [...byTuple.values()], missing };
}

export function measurableFaces(faces: readonly LocalEditorFontFace[]): MeasurableFontFace[] {
  return faces.map((face) => ({
    cacheKey: `sha256:${face.hash}`,
    family: face.family,
    weight: face.weight,
    italic: face.italic,
    bytes: face.bytes,
  }));
}

/** Text nodes among `nodeIds` whose runs name a tuple no resident face serves. */
export function substitutedTextIds(
  graph: SceneGraph,
  nodeIds: readonly string[],
  missing: SceneFonts['missing'],
): string[] {
  if (missing.length === 0) return [];
  const keys = new Set(missing.map((font) => fontTupleKey(font.family, font.weight, font.italic)));
  return nodeIds.filter((id) => {
    const node = graph.getNode(id);
    return (
      node?.components.text !== undefined &&
      scanTextNodeFonts(node).some((font) =>
        keys.has(fontTupleKey(font.family, font.weight, font.italic)),
      )
    );
  });
}
