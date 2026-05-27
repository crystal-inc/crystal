/**
 * coverageSplit — turn each `UnwrappedRun` into one or more sub-runs whose
 * font is guaranteed to cover every codepoint in the sub-run's text. Where
 * the primary font lacks coverage for a grapheme cluster, the sub-run for
 * that cluster swaps to a fallback font (Inter same weight+italic for
 * Latin-ext/Cyrillic/Greek/Vietnamese, existing Noto Sans JP/SC/KR chain
 * for CJK).
 *
 * Cluster-aware (NOT per-codepoint) — necessary for combining marks.
 * "â" decomposed as `a + combining-circumflex` must stay in ONE font; if
 * we split between the base and the combining mark, the mark renders as a
 * floating glyph in the wrong x-position. `Intl.Segmenter` (via the
 * existing `graphemeBoundaries` helper) groups codepoints into UAX#29
 * grapheme clusters which also handle:
 *
 *   - Variation selectors (text vs emoji presentation — VS15/VS16)
 *   - Emoji ZWJ sequences (`👨‍👩‍👧` = woman + ZWJ + woman + ZWJ + girl)
 *   - Hangul Jamo clusters
 *   - Surrogate pairs (CK getGlyphIDs handles via numCodePoints param)
 *
 * Positioning: NO re-measurement. The parent run was measured by Canvas2D
 * with the chain `"Family", "Inter", sans-serif`, so the browser already
 * applied per-cluster fallback during measurement. The resulting
 * `glyphAdvances` (computed downstream in wrap.ts) carries Inter's
 * actual width for `ż` when the primary font lacked it. Splitting the
 * UnwrappedRun is a pure text slice — wrap.ts re-measures each sub-run
 * with its own font and we get matching widths because the browser used
 * the same font during the parent measurement.
 *
 * Cold-start: when CanvasKit isn't loaded yet, `coverageCheck` returns
 * null and we skip the split (return runs unchanged). The existing FOUT
 * mitigation in TextShape covers cold-start rendering. Once CK loads,
 * the next scene-dirty recompute splits properly.
 */
import { graphemeBoundaries } from '../graphemeBoundaries';
import { checkCodepointsCovered } from '../canvaskit/coverageCheck';
import {
  getCoveringSystemFallback,
  getRegistered,
} from '../canvaskit/fontRegistry';
import type { UnwrappedRun } from '../wrap';

/**
 * Resolve which font should render `codepoint` when the primary font
 * `(family, weight, italic)` doesn't cover it. Returns the resolved
 * triple to apply to the sub-run, or null if no fallback is available
 * (caller leaves the cluster on the primary font — renders as tofu, but
 * the cluster boundary is preserved so neighbouring covered text isn't
 * disrupted).
 *
 * Resolution order:
 *   1. CJK system fallback chain (`getCoveringSystemFallback`) — Noto
 *      Sans JP / SC / KR per script. Hits first for CJK codepoints.
 *   2. Inter at the primary's same weight + italic. Inter ships with
 *      Latin-ext + Cyrillic + Greek + Vietnamese static MSDF coverage, so
 *      the vast majority of non-CJK fallback needs resolve here.
 *   3. Inter Regular (400, upright) — always present as static MSDF, so
 *      this branch always returns something when the family is Inter
 *      (italic + bold-italic in cold-start before dynamic bake lands).
 *   4. null — pathological case (Inter Regular not yet registered, doc
 *      opened before bootstrap completed). Caller keeps cluster on primary.
 */
export function resolveFallbackFont(
  codepoint: number,
  primaryWeight: number,
  primaryItalic: boolean,
): { family: string; weight: number; italic: boolean } | null {
  // CJK chain first — codepoints in CJK ranges always belong to a Noto
  // family if registered. Skipping this would route CJK chars to Inter
  // (which doesn't have them) and re-tofu.
  const cjk = getCoveringSystemFallback(codepoint);
  if (cjk) {
    return { family: cjk.family, weight: cjk.weight, italic: cjk.italic };
  }

  // Inter at exact weight + italic — preserves typographic intent for
  // Bold and Italic content. Inter italic + bold-italic are dynamic
  // MSDF so they might not be baked yet at cold start; the registry
  // still has the Skia typeface (registered at bootstrap), so this
  // returns truthy and TextShape's FOUT mitigation handles the bake
  // window via findNearestMsdfInFamily.
  if (getRegistered('Inter', primaryWeight, primaryItalic)) {
    return { family: 'Inter', weight: primaryWeight, italic: primaryItalic };
  }

  // Inter Regular — always present (static MSDF, loaded at boot before
  // any text node can render). Visible style mismatch (bold/italic intent
  // lost) but no tofu.
  if (getRegistered('Inter', 400, false)) {
    return { family: 'Inter', weight: 400, italic: false };
  }

  // Bootstrap not yet complete — defer to caller. Returning null leaves
  // the cluster on the primary font; the next recompute after bootstrap
  // re-runs this resolver and gets a real answer.
  return null;
}

/**
 * Split each UnwrappedRun into sub-runs grouped by grapheme cluster
 * coverage. Runs whose primary font covers every cluster pass through
 * unchanged. Runs with mixed coverage emit one sub-run per consecutive
 * same-font group.
 */
export function splitRunsByCoverage(runs: readonly UnwrappedRun[]): UnwrappedRun[] {
  const out: UnwrappedRun[] = [];
  for (const run of runs) {
    if (run.text.length === 0) {
      out.push(run);
      continue;
    }
    // Resolve the primary typeface. If the family isn't registered yet
    // (cold start, lazy fetch in flight), we can't check coverage — emit
    // the run unchanged. FOUT mitigation in TextShape covers the render.
    const italicBool = run.fontStyle === 'italic';
    const primary = getRegistered(run.fontFamily, run.fontWeight, italicBool);
    if (!primary) {
      out.push(run);
      continue;
    }

    // Walk grapheme clusters. Each cluster is identified by its first
    // codepoint for coverage purposes — if the first codepoint is missing,
    // the whole cluster falls back (combining marks must stay with their
    // base; ZWJ sequences with their components).
    const boundaries = graphemeBoundaries(run.text);
    if (boundaries.length === 0) {
      out.push(run);
      continue;
    }

    // Collect first codepoint of each cluster for batched coverage check.
    // Boundaries are code-unit offsets; clusters span boundary[i] to
    // boundary[i+1] (or text.length for the last one).
    const clusterFirstCps: number[] = [];
    for (let i = 0; i < boundaries.length; i++) {
      const cuOffset = boundaries[i]!;
      const cp = run.text.codePointAt(cuOffset);
      // codePointAt returns undefined only when offset is out of range,
      // which can't happen given boundaries[] is derived from text.length.
      clusterFirstCps.push(cp ?? 0);
    }
    const coverage = checkCodepointsCovered(primary.typeface, clusterFirstCps);

    // If CanvasKit isn't loaded yet — every entry is null — skip the
    // split entirely. Cold-start path; next recompute after CK loads
    // re-runs this and produces real splits.
    if (coverage.every((c) => c === null)) {
      out.push(run);
      continue;
    }

    // Group consecutive clusters by their resolved font. The font is
    // either the primary (covered) or a fallback (resolved per the first
    // codepoint of the cluster). `null` coverage entries are treated as
    // primary so a partial-cache-fill doesn't trigger spurious splits.
    interface Group {
      startBoundaryIdx: number;
      endBoundaryIdx: number; // exclusive
      fallback: { family: string; weight: number; italic: boolean } | null;
    }
    const groups: Group[] = [];
    let currentFallback: Group['fallback'] = null;
    let groupStart = 0;
    for (let i = 0; i < boundaries.length; i++) {
      const covered = coverage[i] !== false; // null or true -> stay on primary
      let fallback: Group['fallback'] = null;
      if (!covered) {
        fallback = resolveFallbackFont(clusterFirstCps[i]!, run.fontWeight, italicBool);
      }
      // Compare fallback to currentFallback by structural equality. Same
      // family + weight + italic means same group; different (or one null
      // vs one truthy) starts a new group.
      const sameAsCurrent =
        (fallback === null && currentFallback === null) ||
        (fallback !== null &&
          currentFallback !== null &&
          fallback.family === currentFallback.family &&
          fallback.weight === currentFallback.weight &&
          fallback.italic === currentFallback.italic);
      if (!sameAsCurrent && i > 0) {
        groups.push({ startBoundaryIdx: groupStart, endBoundaryIdx: i, fallback: currentFallback });
        groupStart = i;
      }
      if (i === 0 || !sameAsCurrent) currentFallback = fallback;
    }
    groups.push({
      startBoundaryIdx: groupStart,
      endBoundaryIdx: boundaries.length,
      fallback: currentFallback,
    });

    // Fast path — single group spanning the whole run. No split needed.
    if (groups.length === 1 && groups[0]!.fallback === null) {
      out.push(run);
      continue;
    }

    // Emit one sub-run per group. Slice text by code-unit boundaries.
    // pmStart/pmEnd: PM positions count CODE UNITS, same as `text.length`,
    // so slicing by boundaries (also code units) keeps PM positions in
    // lockstep. lineHeightPx and all other resolved-mark values propagate
    // unchanged from the parent.
    for (const group of groups) {
      const startCU = boundaries[group.startBoundaryIdx]!;
      const endCU =
        group.endBoundaryIdx >= boundaries.length
          ? run.text.length
          : boundaries[group.endBoundaryIdx]!;
      const slicedText = run.text.slice(startCU, endCU);
      const fb = group.fallback;
      out.push({
        ...run,
        text: slicedText,
        fontFamily: fb?.family ?? run.fontFamily,
        fontWeight: fb?.weight ?? run.fontWeight,
        // italic from fallback (when present) — preserves caller's italic
        // intent through the fallback chain since resolveFallbackFont
        // queried Inter at primary's italic.
        fontStyle: fb ? (fb.italic ? 'italic' : 'normal') : run.fontStyle,
        pmStart: run.pmStart + startCU,
        pmEnd: run.pmStart + endCU,
      });
    }
  }
  return out;
}
