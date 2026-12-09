import type { WebImportLayerNode } from '@repo/api-contracts';
import type { BaseNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  inferResponsiveAutoLayout,
  inferSnapshotAutoLayout,
  createAuthoredFlexState,
  canonicalizeFlexState,
  resolveFlexLayout,
  type ResponsiveAutoLayout,
  type FlexItemLayout,
} from '@repo/engine/layout';

/** Source intent overrides used rectangles only where the native contract can express it. */
export function capturedResponsiveLayout(
  frame: BaseNode,
  children: readonly BaseNode[],
  sources: ReadonlyMap<string, WebImportLayerNode>,
): (ResponsiveAutoLayout & { sourceFallback?: boolean }) | null {
  const source = sources.get(frame.id);
  const css = source?.layout;
  const snapshot = inferResponsiveAutoLayout(frame, children, css?.direction);
  if (!snapshot) return null;
  // Block spacing includes collapsed margins, so recover it from the measured boxes.
  const [top, right, bottom, left] = css?.padding ?? [0, 0, 0, 0];
  const structured =
    css &&
    css.display !== 'block' &&
    (css.display !== 'grid' || css.gridBasis !== undefined);
  const fallbackLayout = {
    ...snapshot.layout,
    sizing: {
      ...snapshot.layout.sizing,
      vertical:
        source?.flow?.sizing.vertical === 'fixed'
          ? ('fixed' as const)
          : snapshot.layout.sizing.vertical,
    },
  };
  let layout = structured
    ? {
        ...DEFAULT_FLEX_LAYOUT,
        direction: css.direction,
        wrap: css.wrap,
        ...(css.display === 'grid'
          ? { wrapTrackSizing: 'equal' as const }
          : {}),
        sizing: {
          horizontal: 'fixed' as const,
          vertical:
            source.flow?.sizing.vertical === 'fixed'
              ? ('fixed' as const)
              : ('hug' as const),
        },
        alignment: css.reverse
          ? {
              ...css.alignment,
              [css.direction]:
                css.alignment[css.direction] === 'start'
                  ? 'end'
                  : css.alignment[css.direction] === 'end'
                    ? 'start'
                    : css.alignment[css.direction],
            }
          : css.alignment,
        distribution: { mode: css.distribution, gap: css.gap },
        counterAxis: { mode: 'auto' as const, gap: css.counterGap },
        padding: { top, right, bottom, left },
        strokesIncludedInLayout: false,
        stacking: css.reverse
          ? ('first-on-top' as const)
          : ('last-on-top' as const),
      }
    : fallbackLayout;
  const items = new Map<string, FlexItemLayout>(snapshot.items);
  for (const child of children) {
    const flow = sources.get(child.id)?.flow;
    if (!flow) continue;
    const fallback = items.get(child.id) ?? DEFAULT_FLEX_ITEM_LAYOUT;
    // Fill on the growing axis creates a dependency cycle. CSS percentage
    // heights in an indefinite parent resolve to their measured/intrinsic size.
    const sizing = { ...flow.sizing };
    // CSS shrink-to-fit blocks are bounded by available space. Native Hug is
    // intrinsic; lower a bounded content container to Fill capped at its source
    // intrinsic width. Text/labels retain their content-sized wrapping contract.
    const boundedContent =
      sizing.horizontal === 'hug' &&
      flow.maxWidth !== undefined &&
      !!child.components.children &&
      !sources.get(child.id)?.textFlow;
    if (boundedContent) sizing.horizontal = 'fill';
    if (layout.sizing.vertical === 'hug' && sizing.vertical === 'fill')
      sizing.vertical = 'hug';
    if (layout.wrap && sizing.vertical === 'fill') sizing.vertical = 'hug';
    items.set(child.id, {
      ...fallback,
      participation:
        child.components.layoutChild?.participation === 'absolute' ||
        (!structured && fallback.participation === 'absolute')
          ? 'absolute'
          : flow.participation,
      sizing,
      bounds: {
        horizontal: {
          ...(flow.minWidth === undefined ? {} : { min: flow.minWidth }),
          ...(flow.maxWidth === undefined
            ? {}
            : {
                max: boundedContent
                  ? Math.min(child.components.transform.width, flow.maxWidth)
                  : flow.maxWidth,
              }),
        },
        vertical: {
          ...(flow.minHeight === undefined ? {} : { min: flow.minHeight }),
          ...(flow.maxHeight === undefined ? {} : { max: flow.maxHeight }),
        },
      },
      ...(layout.wrap && sizing.horizontal === 'fill'
        ? {
            wrapBasis:
              css?.gridBasis ?? flow.basis ?? child.components.transform.width,
          }
        : {}),
    });
  }
  // A column the source sizes by its content (shrink-to-fit) is exactly as
  // wide as its text. Filling it is circular — the column hugs what fills it —
  // and settles at the browser's width, so a wider face wraps the text inside.
  const shrinkToFit = source?.flow?.sizing.horizontal === 'hug';
  const keepTextContentSized = () => {
    if (!shrinkToFit) return;
    for (const child of children) {
      const item = items.get(child.id);
      if (!child.components.text || item?.sizing.horizontal !== 'fill')
        continue;
      items.set(child.id, {
        ...item,
        sizing: { ...item.sizing, horizontal: 'hug' },
      });
    }
  };
  keepTextContentSized();
  let childOrder = structured
    ? css.reverse
      ? children.map((child) => child.id).reverse()
      : children.map((child) => child.id)
    : snapshot.childOrder;
  const reproduces = () => {
    const proposedFrame = {
      ...frame,
      components: {
        ...frame.components,
        children: { ...frame.components.children!, flexLayout: layout },
      },
    };
    const byId = new Map(children.map((child) => [child.id, child]));
    const proposedChildren = childOrder.map((id) => {
      const child = byId.get(id)!;
      return {
        ...child,
        components: { ...child.components, layoutChild: items.get(id)! },
      };
    });
    const authored = createAuthoredFlexState(proposedFrame, proposedChildren, {
      surface: 'web-import',
      revision: 'responsive',
    });
    if (!authored) return false;
    const canonical = canonicalizeFlexState(authored);
    if (canonical.diagnostics.length) return false;
    const resolved = resolveFlexLayout(canonical.state);
    const same = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number },
    ) =>
      (['x', 'y', 'width', 'height'] as const).every(
        // Browser layout quantizes used CSS boxes to 1/64 px.
        (key) => Math.abs(a[key] - b[key]) <= 1 / 64,
      );
    return (
      !resolved.diagnostics.length &&
      same(resolved.container, frame.components.transform) &&
      children.every(
        (child) =>
          items.get(child.id)?.participation !== 'flow' ||
          same(
            resolved.items.get(child.id) ?? child.components.transform,
            child.components.transform,
          ),
      )
    );
  };
  // Measured geometry cannot tell a column sized BY its text from one that
  // constrains it; the capture can. A text the source sized to its content
  // keeps that sizing in the measured fallback, so it is never made to wrap
  // at a width it only happened to fill.
  const contentSizedText = (id: string) => {
    const source = sources.get(id);
    return source?.kind === 'text' && source.flow?.sizing.horizontal === 'hug';
  };
  let sourceFallback = false;
  if (!reproduces()) {
    // Margins, weighted flex and unsupported CSS policy must never silently
    // replace source geometry with a superficially similar native layout.
    layout = fallbackLayout;
    childOrder = snapshot.childOrder;
    sourceFallback = true;
    // Measured spacing can still keep supported Fill bounds. Do not reinstate
    // a fixed source width which inference needed to make fluid to reproduce.
    const sourceItems = new Map(items);
    const resetItems = (keepFill: boolean) => {
      items.clear();
      for (const [id, item] of snapshot.items) {
        const sourceItem = sourceItems.get(id);
        items.set(
          id,
          contentSizedText(id)
            ? { ...item, sizing: { ...item.sizing, horizontal: 'hug' } }
            : keepFill && sourceItem?.sizing.horizontal === 'fill'
              ? {
                  ...item,
                  sizing: { ...item.sizing, horizontal: 'fill' },
                  bounds: {
                    ...item.bounds,
                    horizontal: sourceItem.bounds.horizontal,
                  },
                }
              : item,
        );
      }
    };
    resetItems(true);
    keepTextContentSized();
    if (!reproduces()) {
      resetItems(false);
      keepTextContentSized();
    }
    if (!reproduces()) {
      const measured = inferSnapshotAutoLayout(frame, children, css?.direction);
      return measured
        ? { ...measured, textResize: new Map(), sourceFallback }
        : null;
    }
  }
  // A text's wrapping mode is its horizontal sizing: inference proposes a
  // wrapping mode for every text that spans its column, but only one that
  // still FILLS after the source's own sizing is applied may wrap there.
  const textResize = new Map(
    [...snapshot.textResize].filter(
      ([id]) => items.get(id)?.sizing.horizontal === 'fill',
    ),
  );
  return {
    ...snapshot,
    layout,
    items,
    childOrder,
    textResize,
    ...(sourceFallback ? { sourceFallback } : {}),
  };
}
