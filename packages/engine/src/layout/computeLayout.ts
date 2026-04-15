import type { TransformComponent } from '../nodes/types';
import type { LayoutConfig, LayoutChildConfig } from './types';

export interface LayoutResult {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutChild {
  id: string;
  transform: TransformComponent;
  layoutChild: LayoutChildConfig;
}

/**
 * Core auto-layout algorithm. Pure function: given a parent frame's layout
 * config + children's transforms and layout configs, returns computed
 * positions and sizes for each child.
 */
export function computeLayout(
  parentTransform: TransformComponent,
  layout: LayoutConfig,
  children: readonly LayoutChild[],
): Map<string, LayoutResult> {
  const results = new Map<string, LayoutResult>();

  const isHorizontal = layout.mode === 'horizontal';

  // Axis-aware padding
  const primaryPadStart = isHorizontal ? layout.paddingLeft : layout.paddingTop;
  const primaryPadEnd = isHorizontal ? layout.paddingRight : layout.paddingBottom;
  const crossPadStart = isHorizontal ? layout.paddingTop : layout.paddingLeft;
  const crossPadEnd = isHorizontal ? layout.paddingBottom : layout.paddingRight;

  const parentPrimary = isHorizontal ? parentTransform.width : parentTransform.height;
  const parentCross = isHorizontal ? parentTransform.height : parentTransform.width;

  const primaryAvailable = parentPrimary - primaryPadStart - primaryPadEnd;
  const crossAvailable = parentCross - crossPadStart - crossPadEnd;

  // 1. Split children into flow vs absolute
  const flow: LayoutChild[] = [];
  for (const child of children) {
    if (child.layoutChild.isAbsolute) {
      // Absolute children keep their existing position and size
      results.set(child.id, {
        x: child.transform.x,
        y: child.transform.y,
        width: child.transform.width,
        height: child.transform.height,
      });
    } else {
      flow.push(child);
    }
  }

  if (flow.length === 0) return results;

  // 2. Compute sizes along primary axis
  let fillCount = 0;
  let totalFixed = 0;
  for (const child of flow) {
    if (child.layoutChild.sizingAlongPrimary === 'fill') {
      fillCount++;
    } else {
      const size = isHorizontal ? child.transform.width : child.transform.height;
      totalFixed += size;
    }
  }

  const totalGap = (flow.length - 1) * layout.gap;
  const fillSize =
    fillCount > 0
      ? Math.max(0, primaryAvailable - totalFixed - totalGap) / fillCount
      : 0;

  // Resolve each child's primary and cross sizes
  const resolved: Array<{ child: LayoutChild; primary: number; cross: number }> = [];
  for (const child of flow) {
    const primarySize =
      child.layoutChild.sizingAlongPrimary === 'fill'
        ? fillSize
        : isHorizontal
          ? child.transform.width
          : child.transform.height;

    const crossSize =
      child.layoutChild.sizingAlongCross === 'fill'
        ? crossAvailable
        : isHorizontal
          ? child.transform.height
          : child.transform.width;

    resolved.push({ child, primary: primarySize, cross: crossSize });
  }

  // 3. Compute total content size for alignment
  const totalSizes = resolved.reduce((sum, r) => sum + r.primary, 0);
  const totalContent = totalSizes + totalGap;

  // 4. Compute primary axis starting offset and per-item spacing
  let cursor: number;
  let itemSpacing: number;

  switch (layout.primaryAxisAlign) {
    case 'min':
      cursor = 0;
      itemSpacing = layout.gap;
      break;
    case 'center':
      cursor = (primaryAvailable - totalContent) / 2;
      itemSpacing = layout.gap;
      break;
    case 'max':
      cursor = primaryAvailable - totalContent;
      itemSpacing = layout.gap;
      break;
    case 'space-between': {
      cursor = 0;
      itemSpacing =
        flow.length > 1
          ? (primaryAvailable - totalSizes) / (flow.length - 1)
          : 0;
      break;
    }
  }

  // 5. Position each child
  for (let i = 0; i < resolved.length; i++) {
    const { child, primary, cross } = resolved[i];

    // Cross-axis offset
    let crossOffset: number;
    switch (layout.crossAxisAlign) {
      case 'min':
        crossOffset = 0;
        break;
      case 'center':
        crossOffset = (crossAvailable - cross) / 2;
        break;
      case 'max':
        crossOffset = crossAvailable - cross;
        break;
    }

    const x = isHorizontal
      ? primaryPadStart + cursor
      : crossPadStart + crossOffset;
    const y = isHorizontal
      ? crossPadStart + crossOffset
      : primaryPadStart + cursor;
    const width = isHorizontal ? primary : cross;
    const height = isHorizontal ? cross : primary;

    results.set(child.id, { x, y, width, height });

    cursor += primary + itemSpacing;
  }

  return results;
}

/**
 * Computes the minimum parent size to contain all flow children + padding.
 * Used when the frame's sizing mode is 'hug'.
 */
export function computeHugSize(
  layout: LayoutConfig,
  children: readonly LayoutChild[],
): { width: number; height: number } {
  const isHorizontal = layout.mode === 'horizontal';

  const flow = children.filter((c) => !c.layoutChild.isAbsolute);

  if (flow.length === 0) {
    return {
      width: layout.paddingLeft + layout.paddingRight,
      height: layout.paddingTop + layout.paddingBottom,
    };
  }

  const totalGap = (flow.length - 1) * layout.gap;

  let primarySum = 0;
  let crossMax = 0;

  for (const child of flow) {
    const primarySize = isHorizontal ? child.transform.width : child.transform.height;
    const crossSize = isHorizontal ? child.transform.height : child.transform.width;
    primarySum += primarySize;
    crossMax = Math.max(crossMax, crossSize);
  }

  const primaryTotal = primarySum + totalGap;

  const primaryPadStart = isHorizontal ? layout.paddingLeft : layout.paddingTop;
  const primaryPadEnd = isHorizontal ? layout.paddingRight : layout.paddingBottom;
  const crossPadStart = isHorizontal ? layout.paddingTop : layout.paddingLeft;
  const crossPadEnd = isHorizontal ? layout.paddingBottom : layout.paddingRight;

  const totalPrimary = primaryPadStart + primaryTotal + primaryPadEnd;
  const totalCross = crossPadStart + crossMax + crossPadEnd;

  return {
    width: isHorizontal ? totalPrimary : totalCross,
    height: isHorizontal ? totalCross : totalPrimary,
  };
}
