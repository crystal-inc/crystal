import type { AltLayoutOption } from '@repo/ai/experiments/alt-layouts';

export interface RankBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutCandidate {
  option: AltLayoutOption;
  bounds: ReadonlyMap<string, RankBox>;
}

/** Score weights — alignment, whitespace-balance, and dissimilarity-to-original (sum 1.0; diversity dominant). */
const W_ALIGN = 0.2;
const W_BAL = 0.2;
const W_DIV = 0.6;
/** Below this dissimilarity-from-original a candidate is treated as the original (an echo). */
const ECHO_EPS = 0.02;
/** Two kept candidates closer than this are near-duplicates (incl. merely-similar ones); the worse one is dropped. */
const DUP_EPS = 0.06;

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * Alignment energy of a layout (lower = better aligned). For each box we take 6
 * normalized edge/center references; for each box we find, per ref type, the
 * smallest absolute difference to any OTHER box's same-type ref, transform it
 * through `-log(1 - min(d, 0.99))` (so a near-perfect alignment contributes ~0
 * and a far-apart edge contributes a small positive cost), take the per-box
 * minimum across ref types, and average over the boxes.
 */
export function alignmentCost(
  bounds: ReadonlyMap<string, RankBox>,
  frameW: number,
  frameH: number,
): number {
  const boxes = [...bounds.values()];
  if (boxes.length < 2) return 0;

  const refs = boxes.map((b) => [
    b.x / frameW, // left
    (b.x + b.width / 2) / frameW, // centerX
    (b.x + b.width) / frameW, // right
    b.y / frameH, // top
    (b.y + b.height / 2) / frameH, // centerY
    (b.y + b.height) / frameH, // bottom
  ]);

  let total = 0;
  for (let i = 0; i < refs.length; i++) {
    let boxMin = Infinity;
    for (let r = 0; r < 6; r++) {
      let nearest = Infinity;
      for (let j = 0; j < refs.length; j++) {
        if (j === i) continue;
        const d = Math.abs(refs[i]![r]! - refs[j]![r]!);
        if (d < nearest) nearest = d;
      }
      const g = -Math.log(1 - Math.min(nearest, 0.99));
      if (g < boxMin) boxMin = g;
    }
    total += boxMin;
  }
  return total / refs.length;
}

/**
 * Normalized layout distance in [0, 1] — higher = more different. Mean over the
 * SHARED ids of `0.5*centerDist + 0.5*sizeDist`. No shared ids → fully dissimilar (1).
 */
export function dissimilarity(
  a: ReadonlyMap<string, RankBox>,
  b: ReadonlyMap<string, RankBox>,
  frameW: number,
  frameH: number,
): number {
  let sum = 0;
  let shared = 0;
  for (const [id, ba] of a) {
    const bb = b.get(id);
    if (!bb) continue;
    shared++;
    const acx = ba.x + ba.width / 2;
    const acy = ba.y + ba.height / 2;
    const bcx = bb.x + bb.width / 2;
    const bcy = bb.y + bb.height / 2;
    const centerDist = clamp01(
      (Math.abs(acx - bcx) / frameW + Math.abs(acy - bcy) / frameH) / 2,
    );
    const sizeDist = clamp01(
      (Math.abs(ba.width - bb.width) / frameW + Math.abs(ba.height - bb.height) / frameH) / 2,
    );
    sum += 0.5 * centerDist + 0.5 * sizeDist;
  }
  if (shared === 0) return 1;
  return sum / shared;
}

/**
 * Whitespace-balance energy of a layout in [0, 1] (lower = more balanced). Splits the
 * frame at its center into left/right and top/bottom halves, sums each box's area into
 * the half its center falls in, and reports the mean normalized mass imbalance across the
 * two axes. A layout with mass evenly distributed scores 0; one with everything piled in a
 * single quadrant scores 1. (0 boxes → 0.)
 */
export function balanceCost(
  bounds: ReadonlyMap<string, RankBox>,
  frameW: number,
  frameH: number,
): number {
  const cx = frameW / 2;
  const cy = frameH / 2;

  let massLeft = 0;
  let massRight = 0;
  let massTop = 0;
  let massBottom = 0;
  for (const b of bounds.values()) {
    const area = b.width * b.height;
    const centerX = b.x + b.width / 2;
    const centerY = b.y + b.height / 2;
    if (centerX < cx) massLeft += area;
    else massRight += area;
    if (centerY < cy) massTop += area;
    else massBottom += area;
  }

  const imbalanceX = Math.abs(massLeft - massRight) / (massLeft + massRight + 1e-6);
  const imbalanceY = Math.abs(massTop - massBottom) / (massTop + massBottom + 1e-6);
  return (imbalanceX + imbalanceY) / 2;
}

/** Combined quality score (lower = better). More-different-from-original lowers q. */
function score(
  cand: LayoutCandidate,
  original: ReadonlyMap<string, RankBox>,
  frameW: number,
  frameH: number,
): number {
  const align = alignmentCost(cand.bounds, frameW, frameH);
  const balance = balanceCost(cand.bounds, frameW, frameH);
  const div = dissimilarity(cand.bounds, original, frameW, frameH);
  return W_ALIGN * align + W_BAL * balance + W_DIV * (1 - div);
}

/**
 * Order candidates best→worst and drop (a) options ~identical to the original
 * arrangement and (b) near-duplicates (incl. merely-similar options) of a
 * higher-ranked one. The score blends alignment, whitespace-balance, and
 * dissimilarity-to-original (diversity dominant).
 *
 * Floor: a SUCCESSFUL generation never collapses to nothing. When every option
 * is ~the original — a frame already in its canonical layout (e.g. header /
 * content / nav, where the model can only reproduce the stack) — the echo filter
 * would drop them all and the UI shows a confusing "nothing suggested" despite
 * valid model output. In that case we keep the candidates and let the dedup pick
 * the distinct ones: showing a near-original beats showing nothing after a real
 * generation. (Genuine failures — no children, model error, all-invalid — still
 * yield zero candidates upstream and surface the empty state correctly.)
 */
export function rankLayouts(
  candidates: readonly LayoutCandidate[],
  original: ReadonlyMap<string, RankBox>,
  frameW: number,
  frameH: number,
): AltLayoutOption[] {
  // 1. Drop echoes of the original — unless that would drop everything, in which
  // case keep them all (the floor above): a valid generation must show ≥1 option.
  const nonEcho = candidates.filter(
    (c) => dissimilarity(c.bounds, original, frameW, frameH) >= ECHO_EPS,
  );
  const live = nonEcho.length > 0 ? nonEcho : candidates;

  // 2. Sort ascending by score (lower q = better).
  const sorted = [...live].sort(
    (a, b) => score(a, original, frameW, frameH) - score(b, original, frameW, frameH),
  );

  // 3. Greedy dedup against already-kept candidates.
  const kept: LayoutCandidate[] = [];
  for (const cand of sorted) {
    const isDup = kept.some(
      (k) => dissimilarity(cand.bounds, k.bounds, frameW, frameH) < DUP_EPS,
    );
    if (!isDup) kept.push(cand);
  }

  // 4. Return the kept candidates' options in ranked order.
  return kept.map((k) => k.option);
}
