import type { TransformComponent } from '../nodes/types';
import type {
  CrossAxisAlignSelf,
  LayoutConfig,
  LayoutChildConfig,
} from './types';

export interface LayoutResult {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutChildInput {
  id: string;
  transform: TransformComponent;
  layoutChild?: LayoutChildConfig;
  /**
   * Distance from the child's box top to its FIRST text baseline (px). Supplied
   * by the renderer's auto-layout geometry stage for text children when the parent frame
   * uses `crossAxisAlign: 'baseline'`. `undefined` ⇒ the child bottom-aligns
   * (a non-text child, or a text child whose layout isn't measured yet — the
   * FOUT window; the next layout pass re-feeds the real offset and re-aligns).
   */
  baselineOffset?: number;
}

const DEFAULT_CHILD: LayoutChildConfig = {
  sizingAlongPrimary: 'fixed',
  sizingAlongCross: 'fixed',
  isAbsolute: false,
};

/** Clamp a size to `[min, max]`; `undefined` bounds are "no clamp". `max` is
 *  applied before `min` so a `min > max` config resolves to `min` (min wins,
 *  matching CSS min/max resolution). */
function clampSize(value: number, min: number | undefined, max: number | undefined): number {
  let out = value;
  if (max !== undefined) out = Math.min(out, max);
  if (min !== undefined) out = Math.max(out, min);
  return out;
}

/**
 * Pure layout computation. Returns a map of child ID → computed local position/size.
 *
 * Does NOT mutate inputs. The caller is responsible for applying results to the scene graph.
 */
export function computeLayout(
  parentTransform: TransformComponent,
  layout: LayoutConfig,
  children: readonly LayoutChildInput[],
): Map<string, LayoutResult> {
  const results = new Map<string, LayoutResult>();
  const isHorizontal = layout.mode === 'horizontal';

  const padL = layout.paddingLeft;
  const padR = layout.paddingRight;
  const padT = layout.paddingTop;
  const padB = layout.paddingBottom;

  const availableWidth = Math.max(0, parentTransform.width - padL - padR);
  const availableHeight = Math.max(0, parentTransform.height - padT - padB);
  const primaryAvailable = isHorizontal ? availableWidth : availableHeight;
  const crossAvailable = isHorizontal ? availableHeight : availableWidth;

  // Split children into flow vs absolute
  const flowChildren: LayoutChildInput[] = [];
  for (const child of children) {
    const config = child.layoutChild ?? DEFAULT_CHILD;
    if (config.isAbsolute) {
      const t = child.transform;
      results.set(child.id, { x: t.x, y: t.y, width: t.width, height: t.height });
    } else {
      flowChildren.push(child);
    }
  }

  if (flowChildren.length === 0) return results;

  // Measure children: resolve cross sizes + fixed primary sizes, and record the
  // per-child primary clamp bounds so the freeze-redistribute solver below can
  // resolve fill children against their min/max. Each child's absolute
  // min/max width/height maps onto the primary/cross axes by the parent's mode.
  interface Resolved {
    id: string;
    primarySize: number; // final for fixed; filled in by the solver for fill
    crossSize: number; // final (already clamped)
    isFill: boolean;
    weight: number; // fill flex-grow weight (0 for fixed)
    loPrimary: number | undefined; // primary-axis min clamp
    hiPrimary: number | undefined; // primary-axis max clamp
    baselineOffset: number | undefined;
    /** Per-child cross override; `undefined` ⇒ inherit `layout.crossAxisAlign`. */
    alignSelf: CrossAxisAlignSelf | undefined;
  }
  const resolved: Resolved[] = [];
  let totalFixedPrimary = 0;

  for (const child of flowChildren) {
    const config = child.layoutChild ?? DEFAULT_CHILD;
    const t = child.transform;
    const measuredPrimary = isHorizontal ? t.width : t.height;
    const measuredCross = isHorizontal ? t.height : t.width;

    const minPrimary = isHorizontal ? config.minWidth : config.minHeight;
    const maxPrimary = isHorizontal ? config.maxWidth : config.maxHeight;
    const minCross = isHorizontal ? config.minHeight : config.minWidth;
    const maxCross = isHorizontal ? config.maxHeight : config.maxWidth;

    // Cross size: a fill child stretches to the available cross extent; a fixed
    // child keeps its measured size. Either way the absolute min/max clamp wins.
    const crossBase = config.sizingAlongCross === 'fill' ? crossAvailable : measuredCross;
    const crossSize = clampSize(crossBase, minCross, maxCross);

    const isFill = config.sizingAlongPrimary === 'fill';
    let primarySize = 0;
    if (!isFill) {
      primarySize = clampSize(measuredPrimary, minPrimary, maxPrimary);
      totalFixedPrimary += primarySize;
    }

    resolved.push({
      id: child.id,
      primarySize,
      crossSize,
      isFill,
      weight: isFill ? Math.max(0, config.primaryGrow ?? 1) : 0,
      loPrimary: minPrimary,
      hiPrimary: maxPrimary,
      baselineOffset: child.baselineOffset,
      alignSelf: config.alignSelf,
    });
  }

  // Gap total
  const totalGap = Math.max(0, flowChildren.length - 1) * layout.gap;

  // Free primary space the fill children share (like CSS `flex-grow`).
  const freePool = Math.max(0, primaryAvailable - totalFixedPrimary - totalGap);

  // Iterative freeze-redistribute solver (CSS Flexbox §9.7 min/max resolution):
  // distribute `freePool` among the fill children by weight, then freeze the
  // SIGN-matching violators of the total violation (min-floored items when the
  // net violation is positive, max-capped items when negative, all items when
  // it's exactly zero) — never both signs in one pass. Frozen sizes leave the
  // pool; the remainder redistributes among the still-flexible children. Each
  // pass freezes ≥1 item (or assigns + stops), so it terminates in
  // ≤ (fillCount + 1) passes — bounded, no infinite loop.
  const fillItems = resolved.filter((r) => r.isFill);
  if (fillItems.length > 0) {
    const frozen = new Set<string>();
    let remainingFree = freePool;
    for (let pass = 0; pass <= fillItems.length; pass++) {
      const flexible = fillItems.filter((r) => !frozen.has(r.id));
      if (flexible.length === 0) break;
      const totalWeight = flexible.reduce((s, r) => s + r.weight, 0);
      // Proposal + clamp per item; violation = clamped − proposed (signed):
      // positive ⇒ floored up by a min (min violation), negative ⇒ capped down
      // by a max (max violation). CSS §9.7 "Fix min/max violations".
      const proposals = flexible.map((r) => {
        const proposed = totalWeight > 0 ? (remainingFree * r.weight) / totalWeight : 0;
        const clamped = clampSize(proposed, r.loPrimary, r.hiPrimary);
        return { r, clamped, violation: clamped - proposed };
      });
      // §9.7 "Freeze over-flexed items": the SIGN of the total violation picks
      // which side to freeze this pass. Freezing only the sign-matching side
      // avoids double-applying opposite-direction corrections (a max-cap and a
      // min-floor both pinning at once), which over-allocated the container.
      const totalViolation = proposals.reduce((s, p) => s + p.violation, 0);
      if (totalViolation === 0) {
        // No net violation → accept the clamped size for every remaining
        // flexible item and stop. Also the exact-cancel case (a max −k and a
        // min +k net to 0): freezing all at clamped conserves the total.
        for (const p of proposals) p.r.primarySize = p.clamped;
        break;
      }
      // positive → min-floors dominate → freeze MIN violations (violation > 0)
      // negative → max-caps dominate → freeze MAX violations (violation < 0)
      const freezePositive = totalViolation > 0;
      for (const p of proposals) {
        const matches = freezePositive ? p.violation > 0 : p.violation < 0;
        if (matches) {
          p.r.primarySize = p.clamped;
          frozen.add(p.r.id);
          remainingFree -= p.clamped;
        }
      }
      if (remainingFree < 0) remainingFree = 0;
    }
  }

  // Compute total content size for alignment
  const totalContentPrimary = resolved.reduce((sum, item) => sum + item.primarySize, 0) + totalGap;

  // Primary axis start offset
  let primaryOffset: number;
  let spaceBetween = layout.gap;

  // Free space the distribution modes spread. Like the existing `space-between`
  // branch, the distribute modes IGNORE the fixed `gap` (distribution replaces
  // the gap) — `totalContentPrimary - totalGap` is the pure sum of child sizes,
  // so this is `primaryAvailable − Σ childSizes`.
  const distributableFree = primaryAvailable - (totalContentPrimary - totalGap);
  const n = resolved.length;

  if (layout.primaryAxisAlign === 'center') {
    primaryOffset = (primaryAvailable - totalContentPrimary) / 2;
  } else if (layout.primaryAxisAlign === 'max') {
    primaryOffset = primaryAvailable - totalContentPrimary;
  } else if (layout.primaryAxisAlign === 'space-between' && n > 1) {
    primaryOffset = 0;
    spaceBetween = distributableFree / (n - 1);
  } else if (layout.primaryAxisAlign === 'space-evenly') {
    // equal gaps everywhere incl. both ends: (n + 1) equal slots
    spaceBetween = distributableFree / (n + 1);
    primaryOffset = spaceBetween;
  } else if (layout.primaryAxisAlign === 'space-around') {
    // each child gets an equal margin on both sides → end pads are half the gap
    spaceBetween = distributableFree / n;
    primaryOffset = spaceBetween / 2;
  } else {
    primaryOffset = 0;
  }

  // Baseline cross-align (horizontal only — the host baseline gating): line each
  // child up so its first text baseline sits at `maxBaseline` from the row top.
  // A child's effective baseline is its `baselineOffset` (from the renderer's
  // text layout) or, absent that, its cross size (bottom-align) — so non-text
  // children and FOUT-window text children hang from the bottom.
  // A child participates in the shared baseline only when the PARENT declares
  // one and the child has not overridden it — an `alignSelf` child opts out, so
  // it must not drag the shared baseline toward its own.
  const parentBaseline = isHorizontal && layout.crossAxisAlign === 'baseline';
  const onBaseline = (item: Resolved) =>
    parentBaseline && item.alignSelf === undefined;
  let maxBaseline = 0;
  if (parentBaseline) {
    for (const item of resolved) {
      if (!onBaseline(item)) continue;
      const eff = item.baselineOffset ?? item.crossSize;
      if (eff > maxBaseline) maxBaseline = eff;
    }
  }

  // Position each child
  let cursor = primaryOffset;
  for (const item of resolved) {
    const align = item.alignSelf ?? layout.crossAxisAlign;
    let crossOffset: number;
    if (onBaseline(item)) {
      const eff = item.baselineOffset ?? item.crossSize;
      crossOffset = maxBaseline - eff;
    } else if (align === 'center') {
      crossOffset = (crossAvailable - item.crossSize) / 2;
    } else if (align === 'max') {
      crossOffset = crossAvailable - item.crossSize;
    } else {
      // 'min' — and 'baseline' in a (non-horizontal) vertical layout, which has
      // no baseline meaning, falls back to top/start alignment.
      crossOffset = 0;
    }

    const x = isHorizontal ? padL + cursor : padL + crossOffset;
    const y = isHorizontal ? padT + crossOffset : padT + cursor;
    const width = Math.max(0, isHorizontal ? item.primarySize : item.crossSize);
    const height = Math.max(0, isHorizontal ? item.crossSize : item.primarySize);

    results.set(item.id, { x, y, width, height });
    cursor += item.primarySize + spaceBetween;
  }

  return results;
}

/**
 * Compute the "hug" size of a frame based on its children layout results.
 * Returns the minimum width/height the frame needs to contain its children + padding.
 */
export function computeHugSize(
  layout: LayoutConfig,
  children: readonly LayoutChildInput[],
): { width: number; height: number } {
  const isHorizontal = layout.mode === 'horizontal';
  const flowChildren = children.filter(
    (c) => !(c.layoutChild ?? DEFAULT_CHILD).isAbsolute,
  );

  if (flowChildren.length === 0) {
    return {
      width: layout.paddingLeft + layout.paddingRight,
      height: layout.paddingTop + layout.paddingBottom,
    };
  }

  // A hug frame respects each child's absolute min/max clamp (a min-width child
  // widens the hug; a max caps it), so measure from the CLAMPED sizes.
  const parentBaseline = isHorizontal && layout.crossAxisAlign === 'baseline';
  let primaryTotal = 0;
  let maxCross = 0;
  // Cross extent needed by children that sit OUTSIDE the shared baseline (an
  // `alignSelf` override, or every child when the parent is not baseline-aligned).
  let maxAlignedCross = 0;
  // Baseline hug: the row height is `maxBaseline + maxDescent` (max ascent above
  // the shared baseline + max descent below it), which can exceed `maxCross`
  // because baseline-aligned children spread vertically.
  let maxBaseline = 0;
  let maxDescent = 0;
  const gap = Math.max(0, flowChildren.length - 1) * layout.gap;

  for (const child of flowChildren) {
    const config = child.layoutChild ?? DEFAULT_CHILD;
    const t = child.transform;
    const minPrimary = isHorizontal ? config.minWidth : config.minHeight;
    const maxPrimary = isHorizontal ? config.maxWidth : config.maxHeight;
    const minCross = isHorizontal ? config.minHeight : config.minWidth;
    const maxCrossClamp = isHorizontal ? config.maxHeight : config.maxWidth;
    const primary = clampSize(isHorizontal ? t.width : t.height, minPrimary, maxPrimary);
    const cross = clampSize(isHorizontal ? t.height : t.width, minCross, maxCrossClamp);
    primaryTotal += primary;
    maxCross = Math.max(maxCross, cross);
    if (parentBaseline && config.alignSelf === undefined) {
      const eff = child.baselineOffset ?? cross;
      maxBaseline = Math.max(maxBaseline, eff);
      maxDescent = Math.max(maxDescent, cross - eff);
    } else {
      maxAlignedCross = Math.max(maxAlignedCross, cross);
    }
  }

  primaryTotal += gap;
  // A baseline row is `maxAscent + maxDescent` tall, which can exceed the tallest
  // child. Children that opted out still need to fit, so the extent is whichever
  // demand is larger.
  const crossExtent = parentBaseline
    ? Math.max(maxBaseline + maxDescent, maxAlignedCross)
    : maxCross;

  return {
    width: isHorizontal
      ? layout.paddingLeft + primaryTotal + layout.paddingRight
      : layout.paddingLeft + crossExtent + layout.paddingRight,
    height: isHorizontal
      ? layout.paddingTop + crossExtent + layout.paddingBottom
      : layout.paddingTop + primaryTotal + layout.paddingBottom,
  };
}
