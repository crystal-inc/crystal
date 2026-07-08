import type { TransformComponent } from '../nodes/types';
import type { LayoutConfig, LayoutChildConfig } from './types';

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
}

const DEFAULT_CHILD: LayoutChildConfig = {
  sizingAlongPrimary: 'fixed',
  sizingAlongCross: 'fixed',
  isAbsolute: false,
};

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

  // Measure children: resolve sizes
  const resolved: Array<{ id: string; primarySize: number; crossSize: number; config: LayoutChildConfig }> = [];
  let totalFixedPrimary = 0;
  // Sum of fill children's flex-grow weights (each `primaryGrow`, default 1).
  let totalFillGrow = 0;

  for (const child of flowChildren) {
    const config = child.layoutChild ?? DEFAULT_CHILD;
    const t = child.transform;
    const primarySize = isHorizontal ? t.width : t.height;
    const crossSize = isHorizontal ? t.height : t.width;

    if (config.sizingAlongPrimary === 'fill') {
      totalFillGrow += Math.max(0, config.primaryGrow ?? 1);
    } else {
      totalFixedPrimary += primarySize;
    }

    resolved.push({ id: child.id, primarySize, crossSize, config });
  }

  // Gap total
  const totalGap = Math.max(0, flowChildren.length - 1) * layout.gap;

  // Distribute fill space by weight: each fill child gets a share of the free
  // space proportional to its `primaryGrow` (default 1 ⇒ equal split). Like CSS
  // `flex-grow`: size_i = remaining * grow_i / Σgrow.
  const remainingPrimary = Math.max(0, primaryAvailable - totalFixedPrimary - totalGap);

  // Resolve final sizes
  for (const item of resolved) {
    if (item.config.sizingAlongPrimary === 'fill') {
      const grow = Math.max(0, item.config.primaryGrow ?? 1);
      item.primarySize = totalFillGrow > 0 ? (remainingPrimary * grow) / totalFillGrow : 0;
    }
    if (item.config.sizingAlongCross === 'fill') {
      item.crossSize = crossAvailable;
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

  // Position each child
  let cursor = primaryOffset;
  for (const item of resolved) {
    let crossOffset: number;
    if (layout.crossAxisAlign === 'center') {
      crossOffset = (crossAvailable - item.crossSize) / 2;
    } else if (layout.crossAxisAlign === 'max') {
      crossOffset = crossAvailable - item.crossSize;
    } else {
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

  let primaryTotal = 0;
  let maxCross = 0;
  const gap = Math.max(0, flowChildren.length - 1) * layout.gap;

  for (const child of flowChildren) {
    const t = child.transform;
    const primary = isHorizontal ? t.width : t.height;
    const cross = isHorizontal ? t.height : t.width;
    primaryTotal += primary;
    maxCross = Math.max(maxCross, cross);
  }

  primaryTotal += gap;

  return {
    width: isHorizontal
      ? layout.paddingLeft + primaryTotal + layout.paddingRight
      : layout.paddingLeft + maxCross + layout.paddingRight,
    height: isHorizontal
      ? layout.paddingTop + maxCross + layout.paddingBottom
      : layout.paddingTop + primaryTotal + layout.paddingBottom,
  };
}
