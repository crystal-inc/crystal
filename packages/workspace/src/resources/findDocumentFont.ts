import { fontTupleKey } from '@repo/engine/nodes';
import { inspectFontFace, type FontFaceFacts } from '@repo/shared';
import type {
  WorkspaceFontMetadata,
  WorkspaceFontResource,
} from '../design-document/WorkspaceDoc';

/**
 * The smallest OS/2 weight-class disagreement that marks a stored record as
 * naming another face's bytes: one CSS weight step. Smaller differences are
 * how real fonts label themselves (a "Book" 350 cut, a 380 "Regular").
 */
const WEIGHT_CLASS_TOLERANCE = 100;

/**
 * Whether a stored face may draw `weight`, judged from its own bytes, never
 * from its `axes` record: earlier builds stamped `axes.wght` on static faces
 * too, and stored static Bold bytes as other weights.
 *
 * - A variable face (an `fvar` `wght` axis) draws any weight its axis covers.
 * - A static face draws only its own weight, and only while its OS/2 weight
 *   class agrees with the weight it is stored as.
 * - Bytes that cannot be read are trusted at their stored weight only.
 */
function drawsWeight(
  font: WorkspaceFontMetadata,
  facts: FontFaceFacts | null,
  weight: number,
): boolean {
  if (facts?.weightAxis)
    return weight >= facts.weightAxis.min && weight <= facts.weightAxis.max;
  if (font.weight !== weight) return false;
  const weightClass = readableWeightClass(facts);
  return (
    weightClass === null ||
    Math.abs(weightClass - weight) < WEIGHT_CLASS_TOLERANCE
  );
}

/** The OS/2 weight class, or `null` when the bytes give none in 1–1000. */
function readableWeightClass(facts: FontFaceFacts | null): number | null {
  const weightClass = facts?.weightClass;
  return weightClass === null ||
    weightClass === undefined ||
    weightClass < 1 ||
    weightClass > 1000
    ? null
    : weightClass;
}

/**
 * The stored faces that draw `family` at `weight`: every Unicode subset of
 * the face stored at exactly that weight, else of the nearest stored
 * variable face whose axis covers it, else none (the caller fetches the
 * right face). Only a variable face is ever reused at another weight.
 * `factsOf` reads a face's bytes; it is called only for this family's faces.
 *
 * One face per subset. A document can hold two different binaries for one
 * subset of one tuple (earlier native builds stored a static face under every
 * weight its text used, beside the real one; two devices can store two
 * releases of a family). Every reader draws the same one, by this precedence:
 *
 * 1. the face whose bytes are closest to `weight`: a variable face covering it,
 *    else the static face whose OS/2 weight class is nearest, and bytes that
 *    cannot be read last;
 * 2. then the smallest resource id, in code-unit order. Ids are durable and
 *    the same on every replica; stored order is not.
 *
 * A variable face and a static face whose weight class is exactly `weight`
 * are equally close, so the id decides between them. Of two variable faces
 * stored equally far from `weight`, the lighter stored weight is reused.
 */
export function selectDocumentFonts<T extends WorkspaceFontMetadata>(
  fonts: readonly T[],
  family: string,
  weight: number,
  italic: boolean,
  factsOf: (font: T) => FontFaceFacts | null,
): readonly T[] {
  const candidates = fonts
    .flatMap((font) => {
      if (font.family !== family || font.italic !== italic) return [];
      const facts = factsOf(font);
      if (!drawsWeight(font, facts, weight)) return [];
      return [{ font, distance: bytesWeightDistance(facts, weight) }];
    })
    // Two variable faces stored equally far from `weight` (400 and 500 for
    // 450): the lighter stored weight, so the pick never follows stored order.
    .sort(
      (a, b) =>
        Math.abs(a.font.weight - weight) - Math.abs(b.font.weight - weight) ||
        a.font.weight - b.font.weight,
    );
  const selected = candidates[0];
  if (!selected) return [];
  const bySubset = new Map<string | undefined, (typeof candidates)[number]>();
  for (const candidate of candidates) {
    if (candidate.font.weight !== selected.font.weight) continue;
    const held = bySubset.get(candidate.font.subsetTag);
    if (
      held === undefined ||
      candidate.distance < held.distance ||
      (candidate.distance === held.distance && candidate.font.id < held.font.id)
    )
      bySubset.set(candidate.font.subsetTag, candidate);
  }
  const chosen = new Set([...bySubset.values()].map(({ font }) => font));
  return candidates.flatMap(({ font }) => (chosen.has(font) ? [font] : []));
}

/** How far a face's own bytes are from drawing `weight`; unreadable bytes rank last. */
function bytesWeightDistance(
  facts: FontFaceFacts | null,
  weight: number,
): number {
  if (facts?.weightAxis) return 0;
  const weightClass = readableWeightClass(facts);
  return weightClass === null
    ? Number.POSITIVE_INFINITY
    : Math.abs(weightClass - weight);
}

/**
 * The document's saved fallback faces (`isFallback`), chosen per tuple by
 * {@link selectDocumentFonts} among the fallbacks: one face per subset of each
 * tuple, whatever two binaries a document holds for one of them.
 */
export function selectDocumentFallbackFonts<T extends WorkspaceFontMetadata>(
  fonts: readonly T[],
  factsOf: (font: T) => FontFaceFacts | null,
): readonly T[] {
  const fallbacks = fonts.filter((font) => font.isFallback);
  const tuples = new Map<string, T>();
  for (const font of fallbacks)
    tuples.set(fontTupleKey(font.family, font.weight, font.italic), font);
  return [...tuples.values()].flatMap((font) =>
    selectDocumentFonts(
      fallbacks,
      font.family,
      font.weight,
      font.italic,
      factsOf,
    ),
  );
}

/** {@link selectDocumentFallbackFonts} over faces that carry their bytes. */
export function findDocumentFallbackFonts(
  fonts: readonly WorkspaceFontResource[],
): readonly WorkspaceFontResource[] {
  return selectDocumentFallbackFonts(fonts, (font) =>
    inspectFontFace(font.bytes),
  );
}

/** {@link selectDocumentFonts} over faces that carry their bytes. */
export function findDocumentFonts(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
): readonly WorkspaceFontResource[] {
  return selectDocumentFonts(fonts, family, weight, italic, (font) =>
    inspectFontFace(font.bytes),
  );
}
export function findDocumentFont(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
) {
  return findDocumentFonts(fonts, family, weight, italic)[0];
}
