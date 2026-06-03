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

/** Score weights — alignment vs dissimilarity-to-original. */
const W_ALIGN = 0.34;
const W_DIV = 0.66;
/** Below this dissimilarity-from-original a candidate is treated as the original (an echo). */
const ECHO_EPS = 0.02;
/** Two kept candidates closer than this are near-duplicates; the worse one is dropped. */
const DUP_EPS = 0.02;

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

/** Combined quality score (lower = better). More-different-from-original lowers q. */
function score(
  cand: LayoutCandidate,
  original: ReadonlyMap<string, RankBox>,
  frameW: number,
  frameH: number,
): number {
  const align = alignmentCost(cand.bounds, frameW, frameH);
  const div = dissimilarity(cand.bounds, original, frameW, frameH);
  return W_ALIGN * align + W_DIV * (1 - div);
}

/**
 * Order candidates best→worst and drop (a) options ~identical to the original
 * arrangement and (b) near-duplicates of a higher-ranked option. Phase 1 scores
 * alignment + dissimilarity-to-original; whitespace-balance is added in Task 2.4.
 */
export function rankLayouts(
  candidates: readonly LayoutCandidate[],
  original: ReadonlyMap<string, RankBox>,
  frameW: number,
  frameH: number,
): AltLayoutOption[] {
  // 1. Drop echoes of the original.
  const live = candidates.filter(
    (c) => dissimilarity(c.bounds, original, frameW, frameH) >= ECHO_EPS,
  );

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
