import { getAllRegistered, getRegisteredAllSubsets } from '@repo/renderer';
import type { MeasurableFontFace } from '@repo/renderer/geometry-projection';
import { fontTupleKey, scanDocFontUsages, scanTextNodeFonts, type UsedFontUsage } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { measureDevWork } from '@repo/shared';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';

/** One physical face the editor holds, with the content hash its registry computed. */
export interface LocalEditorFontFace {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly bytes: Uint8Array;
  /** Immutable render bytes when the source owns a registered physical face. */
  readonly resourceBytes?: readonly number[];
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
  /** Best effort: makes the scanned faces and their Unicode subsets resident (cache, then the CDN). */
  ensureResident(usages: readonly UsedFontUsage[], signal?: AbortSignal): Promise<void>;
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
  get resourceBytes() {
    return font.resourceBytes;
  },
  hash: font.hash,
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
  fallbacks: () => getAllRegistered().filter((font) => font.isFallback).map(asFace),
};

export interface SceneFonts {
  /** All resident physical faces the scene uses, including Unicode subsets and fallbacks. */
  readonly faces: readonly LocalEditorFontFace[];
  /** Tuples the scene's text uses that no resident face serves. */
  readonly missing: readonly { family: string; weight: number; italic: boolean }[];
}

/**
 * The same physical faces as the canvas, after ensuring residency. Subsets share a logical
 * tuple but have distinct face identities; a tuple with no resident face is reported missing.
 */
export async function collectSceneFonts(
  graph: Pick<SceneGraph, 'getAllNodes'>,
  source: FontResourceSource,
  signal?: AbortSignal,
): Promise<SceneFonts> {
  const used = measureDevWork('agent.fonts.scan-text-usage', () => scanDocFontUsages(graph));
  if (used.length > 0) {
    try {
      await source.ensureResident(used, signal);
    } catch {
      // Best effort: whatever is resident is used, the rest reported missing.
    }
    signal?.throwIfAborted();
  }
  const byFace = new Map<string, LocalEditorFontFace>();
  const faceKey = (face: LocalEditorFontFace) => JSON.stringify([
    face.family, face.weight, face.italic, face.subsetTag ?? null,
  ]);
  const missing: { family: string; weight: number; italic: boolean }[] = [];
  for (const font of used) {
    const faces = source.faces(font.family, font.weight, font.italic);
    for (const face of faces) byFace.set(faceKey(face), face);
    if (faces.length === 0) missing.push({ family: font.family, weight: font.weight, italic: font.italic });
  }
  for (const fallback of source.fallbacks()) {
    const key = faceKey(fallback);
    const present = byFace.get(key);
    // Preserve the lazy resource leaf: collecting fonts for measurement must
    // not expand their binary into JSON through an object spread.
    byFace.set(key, present ? {
      family: present.family,
      weight: present.weight,
      italic: present.italic,
      bytes: present.bytes,
      hash: present.hash,
      get resourceBytes() {
        return present.resourceBytes;
      },
      ...(present.subsetTag === undefined ? {} : { subsetTag: present.subsetTag }),
      isFallback: true,
    } : fallback);
  }
  return { faces: [...byFace.values()], missing };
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
