import type { TransformComponent } from '../nodes/types';
import type {
  CrossAxisAlignSelf,
  LayoutConfig,
  LayoutChildConfig,
  PrimaryAxisAlign,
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
   * (a non-text child, or a text child whose text layout isn't measured yet — the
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
function clampSize(
  value: number,
  min: number | undefined,
  max: number | undefined,
): number {
  let out = value;
  if (max !== undefined) out = Math.min(out, max);
  if (min !== undefined) out = Math.max(out, min);
  return out;
}

/** One measured flow child, before line assignment and fill resolution. */
interface Resolved {
  id: string;
  /** Final for fixed; filled in by the solver for fill. */
  primarySize: number;
  /** Measured + clamped primary size. Line breaking measures from this. */
  basePrimary: number;
  /** Measured + clamped cross size; a cross-fill child stretches past it. */
  baseCross: number;
  /** Final cross size, resolved against the child's LINE. */
  crossSize: number;
  isFill: boolean;
  isCrossFill: boolean;
  weight: number; // fill flex-grow weight (0 for fixed)
  loPrimary: number | undefined; // primary-axis min clamp
  hiPrimary: number | undefined; // primary-axis max clamp
  loCross: number | undefined;
  hiCross: number | undefined;
  baselineOffset: number | undefined;
  /** Per-child cross override; `undefined` ⇒ inherit `layout.crossAxisAlign`. */
  alignSelf: CrossAxisAlignSelf | undefined;
}

/**
 * Iterative freeze-redistribute solver (CSS Flexbox §9.7 min/max resolution):
 * distribute `freePool` among the fill children by weight, then freeze the
 * SIGN-matching violators of the total violation (min-floored items when the
 * net violation is positive, max-capped items when negative, all items when
 * it's exactly zero) — never both signs in one pass. Frozen sizes leave the
 * pool; the remainder redistributes among the still-flexible children. Each
 * pass freezes ≥1 item (or assigns + stops), so it terminates in
 * ≤ (fillCount + 1) passes — bounded, no infinite loop.
 *
 * Runs per LINE: a wrapped line distributes only its own free space, matching
 * CSS where `flex-grow` never reaches across a line break.
 */
function solveFillSizes(fillItems: readonly Resolved[], freePool: number): void {
  if (fillItems.length === 0) return;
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
      const proposed =
        totalWeight > 0 ? (remainingFree * r.weight) / totalWeight : 0;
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

/**
 * Where a line starts on the primary axis and how far apart its children sit.
 * The `space-*` modes IGNORE the configured `gap` — distribution replaces it.
 */
function primaryPlacement(
  align: PrimaryAxisAlign,
  gap: number,
  primaryAvailable: number,
  items: readonly Resolved[],
): { offset: number; spaceBetween: number } {
  const n = items.length;
  const totalGap = Math.max(0, n - 1) * gap;
  const sumSizes = items.reduce((sum, item) => sum + item.primarySize, 0);
  const totalContentPrimary = sumSizes + totalGap;
  const distributableFree = primaryAvailable - sumSizes;

  if (align === 'center') {
    return {
      offset: (primaryAvailable - totalContentPrimary) / 2,
      spaceBetween: gap,
    };
  }
  if (align === 'max') {
    return {
      offset: primaryAvailable - totalContentPrimary,
      spaceBetween: gap,
    };
  }
  if (align === 'space-between' && n > 1) {
    return { offset: 0, spaceBetween: distributableFree / (n - 1) };
  }
  if (align === 'space-evenly') {
    // equal gaps everywhere incl. both ends: (n + 1) equal slots
    const spaceBetween = distributableFree / (n + 1);
    return { offset: spaceBetween, spaceBetween };
  }
  if (align === 'space-around') {
    // each child gets an equal margin on both sides → end pads are half the gap
    const spaceBetween = distributableFree / n;
    return { offset: spaceBetween / 2, spaceBetween };
  }
  return { offset: 0, spaceBetween: gap };
}

/**
 * Partition flow children into lines.
 *
 * Without `wrap` every child shares one line — the historical
 * single-overflowing-line behaviour, preserved exactly. With `wrap`, a child
 * starts a new line when it no longer fits the primary extent; a line always
 * holds at least one child, so a child wider than the whole line gets its own
 * rather than looping forever.
 *
 * Breaking measures `basePrimary`, never the solved fill size: a `fill` child's
 * grown width is a consequence of which line it landed on, so using it to pick
 * the line would be circular.
 */
function buildLines(
  items: readonly Resolved[],
  wrap: boolean,
  gap: number,
  primaryAvailable: number,
): Resolved[][] {
  if (!wrap || items.length === 0) return items.length ? [[...items]] : [];

  const lines: Resolved[][] = [];
  let current: Resolved[] = [];
  let used = 0;
  for (const item of items) {
    const advance = current.length === 0 ? item.basePrimary : gap + item.basePrimary;
    if (current.length > 0 && used + advance > primaryAvailable) {
      lines.push(current);
      current = [item];
      used = item.basePrimary;
      continue;
    }
    current.push(item);
    used += advance;
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/** The cross extent one line occupies, before cross-fill children stretch into it. */
function lineCrossExtent(
  line: readonly Resolved[],
  parentBaseline: boolean,
): number {
  let maxCross = 0;
  let maxBaseline = 0;
  let maxDescent = 0;
  let sawBaselineChild = false;
  for (const item of line) {
    maxCross = Math.max(maxCross, item.baseCross);
    if (parentBaseline && item.alignSelf === undefined) {
      sawBaselineChild = true;
      const eff = item.baselineOffset ?? item.baseCross;
      maxBaseline = Math.max(maxBaseline, eff);
      maxDescent = Math.max(maxDescent, item.baseCross - eff);
    }
  }
  // A baseline row is `maxAscent + maxDescent` tall, which can exceed the
  // tallest child because baseline-aligned children spread vertically.
  return sawBaselineChild ? Math.max(maxBaseline + maxDescent, maxCross) : maxCross;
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
      results.set(child.id, {
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
      });
    } else {
      flowChildren.push(child);
    }
  }

  if (flowChildren.length === 0) return results;

  // Measure children: resolve the primary/cross base sizes and record the
  // per-child clamp bounds so the freeze-redistribute solver can resolve fill
  // children against their min/max. Each child's absolute min/max width/height
  // maps onto the primary/cross axes by the parent's mode.
  const resolved: Resolved[] = [];

  for (const child of flowChildren) {
    const config = child.layoutChild ?? DEFAULT_CHILD;
    const t = child.transform;
    const measuredPrimary = isHorizontal ? t.width : t.height;
    const measuredCross = isHorizontal ? t.height : t.width;

    const minPrimary = isHorizontal ? config.minWidth : config.minHeight;
    const maxPrimary = isHorizontal ? config.maxWidth : config.maxHeight;
    const minCross = isHorizontal ? config.minHeight : config.minWidth;
    const maxCross = isHorizontal ? config.maxHeight : config.maxWidth;

    const isFill = config.sizingAlongPrimary === 'fill';
    const basePrimary = clampSize(measuredPrimary, minPrimary, maxPrimary);

    resolved.push({
      id: child.id,
      primarySize: isFill ? 0 : basePrimary,
      basePrimary,
      baseCross: clampSize(measuredCross, minCross, maxCross),
      crossSize: 0,
      isFill,
      isCrossFill: config.sizingAlongCross === 'fill',
      weight: isFill ? Math.max(0, config.primaryGrow ?? 1) : 0,
      loPrimary: minPrimary,
      hiPrimary: maxPrimary,
      loCross: minCross,
      hiCross: maxCross,
      baselineOffset: child.baselineOffset,
      alignSelf: config.alignSelf,
    });
  }

  const wrap = layout.wrap === true;
  const parentBaseline = isHorizontal && layout.crossAxisAlign === 'baseline';
  const lines = buildLines(resolved, wrap, layout.gap, primaryAvailable);

  let crossCursor = 0;
  for (const line of lines) {
    // Fill children compete only within their own line.
    const lineGap = Math.max(0, line.length - 1) * layout.gap;
    const fixedPrimary = line
      .filter((item) => !item.isFill)
      .reduce((sum, item) => sum + item.primarySize, 0);
    solveFillSizes(
      line.filter((item) => item.isFill),
      Math.max(0, primaryAvailable - fixedPrimary - lineGap),
    );

    // Without wrap the line spans the whole content box, so `center` / `max`
    // still align against the container exactly as before. With wrap each line
    // is only as tall as its own content.
    const extent = wrap ? lineCrossExtent(line, parentBaseline) : crossAvailable;

    for (const item of line) {
      item.crossSize = item.isCrossFill
        ? clampSize(extent, item.loCross, item.hiCross)
        : item.baseCross;
    }

    // A child participates in the shared baseline only when the PARENT declares
    // one and the child has not overridden it — an `alignSelf` child opts out,
    // so it must not drag the shared baseline toward its own.
    let maxBaseline = 0;
    if (parentBaseline) {
      for (const item of line) {
        if (item.alignSelf !== undefined) continue;
        const eff = item.baselineOffset ?? item.crossSize;
        if (eff > maxBaseline) maxBaseline = eff;
      }
    }

    const { offset, spaceBetween } = primaryPlacement(
      layout.primaryAxisAlign,
      layout.gap,
      primaryAvailable,
      line,
    );

    let cursor = offset;
    for (const item of line) {
      const align = item.alignSelf ?? layout.crossAxisAlign;
      let crossOffset: number;
      if (parentBaseline && item.alignSelf === undefined) {
        const eff = item.baselineOffset ?? item.crossSize;
        crossOffset = maxBaseline - eff;
      } else if (align === 'center') {
        crossOffset = (extent - item.crossSize) / 2;
      } else if (align === 'max') {
        crossOffset = extent - item.crossSize;
      } else {
        // 'min' — and 'baseline' in a (non-horizontal) vertical layout, which has
        // no baseline meaning, falls back to top/start alignment.
        crossOffset = 0;
      }

      const crossPos = crossCursor + crossOffset;
      const x = isHorizontal ? padL + cursor : padL + crossPos;
      const y = isHorizontal ? padT + crossPos : padT + cursor;
      const width = Math.max(0, isHorizontal ? item.primarySize : item.crossSize);
      const height = Math.max(0, isHorizontal ? item.crossSize : item.primarySize);

      results.set(item.id, { x, y, width, height });
      cursor += item.primarySize + spaceBetween;
    }

    // Lines pack from the cross start, separated by `gap`. There is no
    // cross-axis content distribution — see `LayoutConfig.wrap`.
    crossCursor += extent + layout.gap;
  }

  return results;
}

/**
 * Compute the "hug" size of a frame based on its children layout results.
 * Returns the minimum width/height the frame needs to contain its children + padding.
 *
 * `availablePrimary` is the constrained primary extent (content box, padding
 * already removed) a WRAPPING container breaks against. Omit it — or pass
 * `undefined` — when the primary axis hugs too: a container that sizes to its
 * content has nothing to wrap against and resolves to a single line.
 */
export function computeHugSize(
  layout: LayoutConfig,
  children: readonly LayoutChildInput[],
  availablePrimary?: number,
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

  const parentBaseline = isHorizontal && layout.crossAxisAlign === 'baseline';
  const wrap = layout.wrap === true && availablePrimary !== undefined;

  // A hug frame respects each child's absolute min/max clamp (a min-width child
  // widens the hug; a max caps it), so measure from the CLAMPED sizes.
  const measured: Resolved[] = flowChildren.map((child) => {
    const config = child.layoutChild ?? DEFAULT_CHILD;
    const t = child.transform;
    const minPrimary = isHorizontal ? config.minWidth : config.minHeight;
    const maxPrimary = isHorizontal ? config.maxWidth : config.maxHeight;
    const minCross = isHorizontal ? config.minHeight : config.minWidth;
    const maxCross = isHorizontal ? config.maxHeight : config.maxWidth;
    const basePrimary = clampSize(
      isHorizontal ? t.width : t.height,
      minPrimary,
      maxPrimary,
    );
    return {
      id: child.id,
      primarySize: basePrimary,
      basePrimary,
      baseCross: clampSize(
        isHorizontal ? t.height : t.width,
        minCross,
        maxCross,
      ),
      crossSize: 0,
      isFill: config.sizingAlongPrimary === 'fill',
      isCrossFill: config.sizingAlongCross === 'fill',
      weight: 0,
      loPrimary: minPrimary,
      hiPrimary: maxPrimary,
      loCross: minCross,
      hiCross: maxCross,
      baselineOffset: child.baselineOffset,
      alignSelf: config.alignSelf,
    };
  });

  const lines = buildLines(
    measured,
    wrap,
    layout.gap,
    availablePrimary ?? Number.POSITIVE_INFINITY,
  );

  let primaryExtent = 0;
  let crossExtent = 0;
  lines.forEach((line, index) => {
    const lineGap = Math.max(0, line.length - 1) * layout.gap;
    const linePrimary =
      line.reduce((sum, item) => sum + item.basePrimary, 0) + lineGap;
    primaryExtent = Math.max(primaryExtent, linePrimary);
    crossExtent +=
      lineCrossExtent(line, parentBaseline) + (index > 0 ? layout.gap : 0);
  });

  return {
    width: isHorizontal
      ? layout.paddingLeft + primaryExtent + layout.paddingRight
      : layout.paddingLeft + crossExtent + layout.paddingRight,
    height: isHorizontal
      ? layout.paddingTop + crossExtent + layout.paddingBottom
      : layout.paddingTop + primaryExtent + layout.paddingBottom,
  };
}
