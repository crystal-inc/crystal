import type { BaseNode, TextComponent } from '../nodes/types';
import {
  inferSnapshotAutoLayout,
  type SnapshotAutoLayout,
} from './inferSnapshotAutoLayout';
import type { FlexDirection, FlexItemLayout } from './flex';

export interface ResponsiveAutoLayout extends SnapshotAutoLayout {
  readonly textResize: ReadonlyMap<string, TextComponent['autoResize']>;
}

/** Preserve the source boxes, then recover fluid axes and stable wrap thresholds. */
export function inferResponsiveAutoLayout(
  container: BaseNode,
  children: readonly BaseNode[],
  preferredDirection?: FlexDirection,
): ResponsiveAutoLayout | null {
  // Current intrinsic text geometry is already measured by the caller. Treat it
  // as a snapshot during inference, then restore its editable intrinsic mode.
  const measuredChildren = children.map((child) =>
    child.components.text
      ? {
          ...child,
          components: {
            ...child.components,
            text: { ...child.components.text, autoResize: 'fixed' as const },
          },
        }
      : child,
  );
  const snapshot = inferSnapshotAutoLayout(
    container,
    measuredChildren,
    preferredDirection,
  );
  if (!snapshot) return null;
  const { layout } = snapshot;
  const innerWidth =
    container.components.transform.width -
    layout.padding.left -
    layout.padding.right;
  const flow = children.filter(
    (child) => snapshot.items.get(child.id)?.participation === 'flow',
  );
  const plain = flow.every(
    (child) =>
      !child.components.transform.rotation && !child.components.transform.skew,
  );
  const equalCards =
    plain &&
    flow.length > 1 &&
    flow.every(
      (child) =>
        !!child.components.children &&
        Math.abs(
          child.components.transform.width -
            flow[0]!.components.transform.width,
        ) < 1e-6,
    );
  const wrapsCards = layout.direction === 'horizontal' && equalCards;
  const items = new Map<string, FlexItemLayout>(snapshot.items);
  const textResize = new Map<string, TextComponent['autoResize']>();
  for (const child of flow) {
    const item = items.get(child.id)!;
    const transform = child.components.transform;
    const untransformed = !transform.rotation && !transform.skew;
    const fillsWidth =
      untransformed &&
      (wrapsCards || Math.abs(transform.width - innerWidth) < 1e-6);
    const intrinsicHeight =
      !!child.components.text ||
      child.components.children?.flexLayout?.sizing.vertical === 'hug';
    items.set(child.id, {
      ...item,
      sizing: {
        horizontal: fillsWidth ? 'fill' : item.sizing.horizontal,
        vertical: intrinsicHeight ? 'hug' : item.sizing.vertical,
      },
      ...(wrapsCards ? { wrapBasis: transform.width } : {}),
      ...(child.components.text?.autoResize === 'fixed'
        ? {
            bounds: {
              ...item.bounds,
              vertical: {
                ...item.bounds.vertical,
                min: Math.max(item.bounds.vertical.min ?? 0, transform.height),
              },
            },
          }
        : {}),
    });
    if (child.components.text && fillsWidth)
      textResize.set(child.id, 'auto-height');
  }
  return {
    ...snapshot,
    layout: {
      ...layout,
      sizing: {
        ...layout.sizing,
        vertical: flow.length ? 'hug' : layout.sizing.vertical,
      },
      ...(wrapsCards ? { wrap: true, wrapTrackSizing: 'equal' as const } : {}),
    },
    items,
    textResize,
  };
}
