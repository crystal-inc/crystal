import type { MeasurableFontFace } from '@repo/renderer/geometry-projection';
import {
  fontTupleKey,
  scanDocFontUsages,
  scanTextNodeFonts,
  type UsedFontUsage,
  type UsedFont,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { measureDevWork } from '@repo/shared';

/** One physical face the editor holds, with the content hash its registry computed. */
export interface LocalEditorFontFace {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly bytes: Uint8Array;
  /** Immutable render bytes when the source owns a registered physical face. */
  readonly resourceBytes?: readonly number[];
  readonly prepareResourceBytes?: (
    drive: (
      steps: Generator<void, readonly number[], void>,
    ) => Promise<readonly number[]>,
  ) => Promise<readonly number[]>;
  /** Hex SHA-256 of `bytes`. */
  readonly hash: string;
  readonly subsetTag?: string;
  readonly bundled?: boolean;
  readonly unicodeRanges?: readonly (readonly [number, number])[];
  readonly isFallback?: boolean;
}

/**
 * Where an answer to the on-device agent gets its font bytes: the editor's own residency, so a
 * design is measured and drawn with the faces the canvas draws it with.
 */
export interface FontResourceSource {
  /** Best effort: makes the scanned faces and their Unicode subsets resident (cache, then the CDN). */
  ensureResident(
    usages: readonly UsedFontUsage[],
    signal?: AbortSignal,
  ): Promise<void>;
  /** The resident faces of one tuple, the canonical (unsubsetted) face first. */
  faces(
    family: string,
    weight: number,
    italic: boolean,
  ): readonly LocalEditorFontFace[];
  /** The registry's text fallback faces. */
  fallbacks(): readonly LocalEditorFontFace[];
}

export interface SceneFonts {
  /** All resident physical faces the scene uses, including Unicode subsets and fallbacks. */
  readonly faces: readonly LocalEditorFontFace[];
  /** Tuples the scene's text uses that no resident face serves. */
  readonly missing: readonly {
    family: string;
    weight: number;
    italic: boolean;
  }[];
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
  return collectUsedSceneFonts(sceneFontUsages(graph), source, signal);
}

export function sceneFontUsages(
  graph: Pick<SceneGraph, 'getAllNodes'>,
): UsedFontUsage[] {
  return measureDevWork('agent.fonts.scan-text-usage', () =>
    scanDocFontUsages(graph),
  );
}

/** Resolve the exact requested tuples after scanning a scene in another realm. */
export async function collectUsedSceneFonts(
  used: readonly UsedFontUsage[],
  source: FontResourceSource,
  signal?: AbortSignal,
): Promise<SceneFonts> {
  signal?.throwIfAborted();
  if (used.length > 0) {
    try {
      await source.ensureResident(used, signal);
    } catch {
      // Best effort: whatever is resident is used, the rest reported missing.
    }
    signal?.throwIfAborted();
  }
  return residentSceneFonts(used, source);
}

/** Snapshot already registered faces without loading or publishing any font in this realm. */
export function residentSceneFonts(
  used: readonly UsedFont[],
  source: Pick<FontResourceSource, 'faces' | 'fallbacks'>,
): SceneFonts {
  const byFace = new Map<string, LocalEditorFontFace>();
  const faceKey = (face: LocalEditorFontFace) =>
    JSON.stringify([
      face.family,
      face.weight,
      face.italic,
      face.subsetTag ?? null,
    ]);
  const missing: { family: string; weight: number; italic: boolean }[] = [];
  for (const font of used) {
    const faces = source.faces(font.family, font.weight, font.italic);
    for (const face of faces) byFace.set(faceKey(face), face);
    if (faces.length === 0)
      missing.push({
        family: font.family,
        weight: font.weight,
        italic: font.italic,
      });
  }
  for (const fallback of source.fallbacks()) {
    const key = faceKey(fallback);
    const present = byFace.get(key);
    // Preserve the lazy resource leaf: collecting fonts for measurement must
    // not expand their binary into JSON through an object spread.
    byFace.set(
      key,
      present
        ? {
            family: present.family,
            weight: present.weight,
            italic: present.italic,
            bytes: present.bytes,
            hash: present.hash,
            bundled: present.bundled,
            unicodeRanges: present.unicodeRanges,
            get resourceBytes() {
              return present.resourceBytes;
            },
            prepareResourceBytes: present.prepareResourceBytes,
            ...(present.subsetTag === undefined
              ? {}
              : { subsetTag: present.subsetTag }),
            isFallback: true,
          }
        : fallback,
    );
  }
  return { faces: [...byFace.values()], missing };
}

export function measurableFaces(
  faces: readonly LocalEditorFontFace[],
): MeasurableFontFace[] {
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
  const keys = new Set(
    missing.map((font) => fontTupleKey(font.family, font.weight, font.italic)),
  );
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
