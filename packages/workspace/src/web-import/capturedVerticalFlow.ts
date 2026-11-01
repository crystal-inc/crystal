import type { WebImportLayerNode } from '@repo/api-contracts';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  canonicalizeFlexState,
  createAuthoredFlexState,
  resolveFlexLayout,
  type FlexAlignment,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';

const EPSILON = 1 / 64;
const close = (a: number, b: number) => Math.abs(a - b) <= EPSILON;

/** Verify every box before replacing CSS flow with editable native layout. */
function reproduces(frame: BaseNode, children: readonly BaseNode[]): boolean {
  const authored = createAuthoredFlexState(frame, children, {
    surface: 'web-import',
    revision: 'vertical-flow',
  });
  if (!authored) return false;
  const canonical = canonicalizeFlexState(authored);
  if (canonical.diagnostics.length) return false;
  const resolved = resolveFlexLayout(canonical.state);
  const same = (
    a: Pick<
      BaseNode['components']['transform'],
      'x' | 'y' | 'width' | 'height'
    >,
    b: typeof a,
  ) =>
    (['x', 'y', 'width', 'height'] as const).every((key) =>
      close(a[key], b[key]),
    );
  return (
    !resolved.diagnostics.length &&
    same(resolved.container, frame.components.transform) &&
    children.every(
      (child) =>
        child.components.layoutChild?.participation === 'absolute' ||
        same(
          resolved.items.get(child.id) ?? child.components.transform,
          child.components.transform,
        ),
    )
  );
}

/**
 * CSS block margins and per-item centering cannot be one native flex gap.
 * Lower those reservations to transparent Fill/Hug frames, instead of turning
 * real flow siblings into absolute layers. No source IDs or paint order change.
 * Overlap, transforms and unrepresentable sizing retain the existing fallback.
 */
export function capturedVerticalFlow(
  frame: BaseNode,
  children: readonly BaseNode[],
  sources: ReadonlyMap<string, WebImportLayerNode>,
  forceWrappers = false,
): {
  frame: BaseNode;
  children: BaseNode[];
  nestedChildren: BaseNode[];
} | null {
  const source = sources.get(frame.id);
  const css = source?.layout;
  if (
    !css ||
    !(
      css.display === 'block' ||
      (css.display === 'flex' &&
        css.direction === 'vertical' &&
        css.alignment.vertical === 'start' &&
        !css.wrap &&
        !css.reverse &&
        css.distribution === 'packed')
    )
  )
    return null;
  const [top, right, cssBottom, left] = css.padding;
  const width = frame.components.transform.width - left - right;
  if (width < 0) return null;
  const flow = children.filter(
    (child) =>
      sources.get(child.id)?.flow?.participation === 'flow' &&
      child.components.layoutChild?.participation !== 'absolute',
  );
  if (!flow.length || children.some((child) => !sources.get(child.id)?.flow))
    return null;
  let previousBottom = top;
  const rows: {
    child: BaseNode;
    item: FlexItemLayout;
    gap: number;
    alignment: FlexAlignment | null;
  }[] = [];
  for (const child of flow) {
    const box = child.components.transform;
    const intent = sources.get(child.id)!.flow!;
    const boundedContent =
      intent.sizing.horizontal === 'hug' &&
      intent.maxWidth !== undefined &&
      !!child.components.children &&
      !sources.get(child.id)?.textFlow;
    if (
      box.rotation ||
      box.skew ||
      box.y < previousBottom - EPSILON ||
      box.x < left - EPSILON ||
      box.x + box.width > left + width + EPSILON
    )
      return null;
    const alignment = close(box.width, width)
      ? null
      : close(box.x, left)
        ? 'start'
        : close(box.x + box.width, left + width)
          ? 'end'
          : close(box.x + box.width / 2, left + width / 2)
            ? 'center'
            : null;
    // An arbitrary horizontal indent is not proof of auto centering.
    if (alignment === null && !close(box.width, width)) return null;
    rows.push({
      child,
      gap: Math.max(0, box.y - previousBottom),
      alignment,
      item: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: {
          ...intent.sizing,
          horizontal: boundedContent ? 'fill' : intent.sizing.horizontal,
          vertical:
            intent.sizing.vertical === 'fill'
              ? 'fixed'
              : intent.sizing.vertical,
        },
        bounds: {
          horizontal: {
            ...(intent.minWidth === undefined ? {} : { min: intent.minWidth }),
            ...(intent.maxWidth === undefined
              ? {}
              : {
                  max: boundedContent
                    ? Math.min(box.width, intent.maxWidth)
                    : intent.maxWidth,
                }),
          },
          vertical: {
            ...(intent.minHeight === undefined
              ? {}
              : { min: intent.minHeight }),
            ...(intent.maxHeight === undefined
              ? {}
              : { max: intent.maxHeight }),
          },
        },
      },
    });
    previousBottom = box.y + box.height;
  }
  const measuredBottom = frame.components.transform.height - previousBottom;
  if (measuredBottom < -EPSILON) return null;
  // A min-height floor supplies free space, not a permanent bottom margin.
  const bottom =
    (source?.flow?.minHeight ?? -Infinity) >=
    frame.components.transform.height - EPSILON
      ? cssBottom
      : measuredBottom;
  const layout: FlexLayout = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'vertical',
    distribution: { mode: 'packed', gap: 0 },
    sizing: {
      horizontal: 'fixed',
      vertical: source?.flow?.sizing.vertical === 'fixed' ? 'fixed' : 'hug',
    },
    padding: { top, right, bottom: Math.max(0, bottom), left },
    strokesIncludedInLayout: false,
  };
  const absoluteItem = {
    ...DEFAULT_FLEX_ITEM_LAYOUT,
    participation: 'absolute' as const,
  };
  const withLayout = (layout: FlexLayout): BaseNode => ({
    ...frame,
    components: {
      ...frame.components,
      children: { ...frame.components.children!, flexLayout: layout },
    },
  });
  const byId = new Map(rows.map((row) => [row.child.id, row]));
  const alignment =
    rows.find((row) => row.alignment !== null)?.alignment ?? 'start';
  const gap = rows[1]?.gap ?? 0;
  if (
    !forceWrappers &&
    rows.every(
      (row, index) =>
        (index === 0 || close(row.gap, gap)) &&
        (row.alignment === null || row.alignment === alignment),
    )
  ) {
    const direct = withLayout({
      ...layout,
      alignment: { horizontal: alignment, vertical: 'start' },
      distribution: { mode: 'packed', gap },
      padding: { ...layout.padding, top: top + rows[0]!.gap },
    });
    const directChildren = children.map((child) => ({
      ...child,
      components: {
        ...child.components,
        layoutChild: byId.get(child.id)?.item ?? absoluteItem,
      },
    }));
    if (reproduces(direct, directChildren))
      return { frame: direct, children: directChildren, nestedChildren: [] };
  }
  const nestedChildren: BaseNode[] = [];
  const lowered = children.map((child) => {
    const row = byId.get(child.id);
    if (!row)
      return {
        ...child,
        components: { ...child.components, layoutChild: absoluteItem },
      };
    const box = child.components.transform;
    const wrapper = createNode('frame', {
      transform: {
        x: left,
        y: box.y - row.gap,
        width,
        height: row.gap + box.height,
      },
      fills: { fills: [] },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          distribution: { mode: 'packed', gap: 0 },
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          alignment: {
            horizontal: row.alignment ?? 'start',
            vertical: 'start',
          },
          padding: { top: row.gap, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: false,
        },
      },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'hug' },
      },
    });
    // createNode applies authoring pixel quantization; import owns measured CSS boxes.
    wrapper.components.transform = {
      ...wrapper.components.transform,
      x: left,
      y: box.y - row.gap,
      width,
      height: row.gap + box.height,
    };
    wrapper.name = `${child.name} spacing`;
    wrapper.parentId = frame.id;
    if (child.components.componentLayer)
      wrapper.components.componentLayer = {
        id: componentLayerId(`spacing:${child.components.componentLayer.id}`),
      };
    const nested = {
      ...child,
      parentId: wrapper.id,
      components: {
        ...child.components,
        transform: { ...box, x: box.x - left, y: row.gap },
        layoutChild: row.item,
      },
    };
    if (!reproduces(wrapper, [nested])) return null;
    nestedChildren.push(nested);
    return wrapper;
  });
  if (lowered.some((child) => child === null)) return null;
  const loweredChildren = lowered.filter(
    (child): child is BaseNode => child !== null,
  );
  const proposed = withLayout(layout);
  return reproduces(proposed, loweredChildren)
    ? { frame: proposed, children: loweredChildren, nestedChildren }
    : null;
}
