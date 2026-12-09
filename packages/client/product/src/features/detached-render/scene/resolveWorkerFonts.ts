import { fontTupleKey, type UsedFontUsage } from '@repo/engine/nodes';
import type {
  FontResourceSource,
  LocalEditorFontFace,
  SceneFonts,
} from './sceneFonts';

const keyOf = (
  face: Pick<LocalEditorFontFace, 'family' | 'weight' | 'italic'>,
) => fontTupleKey(face.family, face.weight, face.italic);

/** Resolve missing faces in the worker's font registry. The open editor only lends resident bytes. */
export async function resolveWorkerFonts(
  usages: readonly UsedFontUsage[],
  resident: SceneFonts,
  signal: AbortSignal,
  workerSource?: FontResourceSource,
): Promise<SceneFonts> {
  const faces = new Map<string, Map<string | undefined, LocalEditorFontFace>>();
  function add(face: LocalEditorFontFace) {
    const key = keyOf(face);
    const subsets =
      faces.get(key) ?? new Map<string | undefined, LocalEditorFontFace>();
    if (!subsets.has(face.subsetTag)) subsets.set(face.subsetTag, face);
    faces.set(key, subsets);
  }
  for (const face of resident.faces) add(face);
  const needed: UsedFontUsage[] = [];
  for (const usage of usages) {
    const known = faces.get(keyOf(usage));
    if (!known?.size) {
      needed.push(usage);
      continue;
    }
    const physical = [...known.values()];
    if (physical.some((face) => face.bundled)) continue;
    const codepoints = usage.codepoints.filter(
      (codepoint) =>
        !physical.some((face) =>
          face.unicodeRanges?.some(
            ([lo, hi]) => lo <= codepoint && codepoint <= hi,
          ),
        ),
    );
    if (codepoints.length) needed.push({ ...usage, codepoints });
  }
  signal.throwIfAborted();
  if (!needed.length) return resident;
  const source =
    workerSource ?? (await import('./editorFonts')).editorFontResourceSource;
  try {
    await source.ensureResident(needed, signal);
  } catch {
    // Residency is best effort. Report unavailable faces and retain the editor's exact fallbacks.
  }
  signal.throwIfAborted();
  for (const usage of needed) {
    for (const face of source.faces(usage.family, usage.weight, usage.italic))
      add(face);
  }
  return {
    faces: [...faces.values()].flatMap((subsets) => [...subsets.values()]),
    missing: resident.missing.filter((tuple) => !faces.has(keyOf(tuple))),
  };
}
