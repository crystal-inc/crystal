import type { BaseNode } from '../../nodes/types';
import { getAutoLayoutConfig } from '../../nodes/typeConfig/accessors';
import type {
  AuthoredFlexItemState,
  AuthoredFlexState,
  FlexSourceProvenance,
  FlexLayout,
} from './types';
import { resolveCurrentLayoutBox } from './resolveCurrentLayoutBox';

type FlexDependencyPolicy = 'reject' | 'preserve-container-snapshot';

/** Shared participation predicate for current Flex projection and authoring. */
export function isCurrentFlexFlowChild(child: BaseNode): boolean {
  return (
    getAutoLayoutConfig(child).participates &&
    child.components.appearance.visible &&
    child.components.layoutChild?.participation !== 'absolute'
  );
}

/**
 * Whether `child`'s parent gives it its size on `axis`: that size is definite
 * for the child's own layout, whatever it authors. A wrapping parent leaves
 * the axis across its lines to the child's content.
 */
function isAllocatedByParent(
  child: BaseNode,
  parentLayout: FlexLayout,
  axis: 'horizontal' | 'vertical',
): boolean {
  return (
    child.components.layoutChild?.sizing[axis] === 'fill' &&
    (!parentLayout.wrap || parentLayout.direction === axis)
  );
}

/**
 * Whether the layout of `child`, a Flex container in the flow of a parent laid
 * out as `parentLayout`, depends on more of that parent than the box it is
 * given: on an axis it both fills and hugs, the parent says which one counts.
 * Hugged, its box follows from its content; filled, it breaks its own lines.
 */
export function followsParentFlexMode(
  child: BaseNode,
  parentLayout: FlexLayout,
): boolean {
  const own = child.components.children?.flexLayout;
  if (!own || !isCurrentFlexFlowChild(child)) return false;
  return (['horizontal', 'vertical'] as const).some(
    (axis) =>
      own.sizing[axis] === 'hug' &&
      child.components.layoutChild?.sizing[axis] === 'fill' &&
      (own.wrap || !isAllocatedByParent(child, parentLayout, axis)),
  );
}

function createFlexState(
  container: BaseNode,
  children: readonly BaseNode[],
  provenance: FlexSourceProvenance,
  dependencyPolicy: FlexDependencyPolicy,
  effectiveContainerVisible = container.components.appearance.visible,
  baselineOffsets: ReadonlyMap<string, number | null | undefined> = new Map(),
  parentLayout: FlexLayout | null = null,
): AuthoredFlexState | null {
  const flexLayout = container.components.children?.flexLayout;
  if (!flexLayout) return null;

  const flowChildren = effectiveContainerVisible
    ? children.filter(isCurrentFlexFlowChild)
    : [];
  const sizing = { ...flexLayout.sizing };
  // A parent-allocated axis is definite for this occurrence's descendants.
  // Preserve authored Hug so it resumes if the node leaves that flow.
  if (
    dependencyPolicy === 'preserve-container-snapshot' &&
    effectiveContainerVisible &&
    parentLayout &&
    isCurrentFlexFlowChild(container)
  ) {
    for (const axis of ['horizontal', 'vertical'] as const) {
      if (isAllocatedByParent(container, parentLayout, axis))
        sizing[axis] = 'fixed';
    }
  }
  const horizontal = flexLayout.direction === 'horizontal';
  const mainSizing = horizontal ? sizing.horizontal : sizing.vertical;
  const crossSizing = horizontal ? sizing.vertical : sizing.horizontal;
  const mainAxis = horizontal ? 'horizontal' : 'vertical';
  const crossAxis = horizontal ? 'vertical' : 'horizontal';
  const wrappedCrossFill =
    flexLayout.wrap &&
    children.some(
      (child) => child.components.layoutChild?.sizing[crossAxis] === 'fill',
    );
  const mainFillUnderHug =
    mainSizing === 'hug' &&
    flowChildren.some(
      (child) => child.components.layoutChild?.sizing[mainAxis] === 'fill',
    );
  const onlyCrossFillUnderHug =
    crossSizing === 'hug' &&
    flowChildren.length > 0 &&
    flowChildren.every(
      (child) => child.components.layoutChild?.sizing[crossAxis] === 'fill',
    );
  const automaticDistributionUnderHug =
    mainSizing === 'hug' &&
    flowChildren.length > 0 &&
    flexLayout.distribution.mode !== 'packed';
  if (
    dependencyPolicy === 'reject' &&
    (wrappedCrossFill ||
      mainFillUnderHug ||
      onlyCrossFillUnderHug ||
      automaticDistributionUnderHug)
  ) {
    return null;
  }

  const items: AuthoredFlexItemState[] = children.map((child) => {
    const item = child.components.layoutChild;
    const nestedLayoutBox = resolveCurrentLayoutBox(child);
    const measuredBaseline = baselineOffsets.get(child.id);
    const sizing = item?.sizing ?? {
      horizontal: 'fixed' as const,
      vertical: 'fixed' as const,
    };
    return {
      id: child.id,
      sizing:
        dependencyPolicy === 'preserve-container-snapshot' &&
        flexLayout.wrap &&
        sizing[crossAxis] === 'fill'
          ? { ...sizing, [crossAxis]: 'fixed' as const }
          : sizing,
      participation:
        effectiveContainerVisible && isCurrentFlexFlowChild(child)
          ? 'flow'
          : !effectiveContainerVisible || !child.components.appearance.visible
            ? 'excluded-hidden'
            : 'absolute',
      geometry: child.components.transform,
      ...(item?.wrapBasis === undefined ? {} : { wrapBasis: item.wrapBasis }),
      bounds: {
        horizontal: item?.bounds.horizontal ?? {},
        vertical: item?.bounds.vertical ?? {},
      },
      // Fill equalizes content areas inside padding. An Inside stroke insets
      // the item's own children but is painted within its box, so it never
      // takes a share of the parent's Fill allocation: a stroked card and its
      // unstroked sibling get the same outer size.
      nonContentInsets: {
        horizontal: nestedLayoutBox
          ? nestedLayoutBox.padding.left + nestedLayoutBox.padding.right
          : 0,
        vertical: nestedLayoutBox
          ? nestedLayoutBox.padding.top + nestedLayoutBox.padding.bottom
          : 0,
      },
      layoutStrokeInsets: {
        horizontal: nestedLayoutBox
          ? nestedLayoutBox.layoutStroke.left +
            nestedLayoutBox.layoutStroke.right
          : 0,
        vertical: nestedLayoutBox
          ? nestedLayoutBox.layoutStroke.top +
            nestedLayoutBox.layoutStroke.bottom
          : 0,
      },
      ...(measuredBaseline === undefined || measuredBaseline === null
        ? {}
        : { baselineOffset: measuredBaseline }),
    };
  });

  const containerLayoutBox = resolveCurrentLayoutBox(container);
  if (dependencyPolicy === 'preserve-container-snapshot') {
    if (mainFillUnderHug || automaticDistributionUnderHug) {
      sizing[mainAxis] = 'fixed';
    }
    // Wrapped cross Fill is first projected as Fixed on every item, so it now
    // supplies intrinsic cross size and no longer forces the parent axis.
    if (onlyCrossFillUnderHug && !flexLayout.wrap) {
      sizing[crossAxis] = 'fixed';
    }
  }
  return {
    container: {
      ...flexLayout,
      sizing,
      geometry: container.components.transform,
      bounds: {
        horizontal: container.components.layoutChild?.bounds.horizontal ?? {},
        vertical: container.components.layoutChild?.bounds.vertical ?? {},
      },
      layoutStroke: containerLayoutBox?.layoutStroke,
    },
    items,
    provenance,
  };
}

/** Decode persisted scene nodes into the strict current solver contract. */
export function createAuthoredFlexState(
  container: BaseNode,
  children: readonly BaseNode[],
  provenance: FlexSourceProvenance,
  effectiveContainerVisible = container.components.appearance.visible,
  baselineOffsets: ReadonlyMap<string, number | null | undefined> = new Map(),
): AuthoredFlexState | null {
  return createFlexState(
    container,
    children,
    provenance,
    'reject',
    effectiveContainerVisible,
    baselineOffsets,
  );
}

/**
 * Decode an effective runtime occurrence without mutating its authored source.
 * Parent-driven Fill makes that axis definite for nested layout, even when
 * the container itself authors Hug. Supply the effective parent layout for
 * occurrences that participate in an enclosing flow.
 * Visibility, variable modes, and instance overrides can reactivate a dormant
 * Fill/Auto dependency after the persisted graph was validated. In that case
 * the current snapshot supplies the otherwise missing definite size: the
 * conflicting parent axis is projected as Fixed, while unsupported wrapped
 * cross-axis Fill is projected as Fixed on the item.
 */
export function createRuntimeFlexState(
  container: BaseNode,
  children: readonly BaseNode[],
  provenance: FlexSourceProvenance,
  effectiveContainerVisible = container.components.appearance.visible,
  baselineOffsets: ReadonlyMap<string, number | null | undefined> = new Map(),
  parentLayout: FlexLayout | null = null,
): AuthoredFlexState | null {
  return createFlexState(
    container,
    children,
    provenance,
    'preserve-container-snapshot',
    effectiveContainerVisible,
    baselineOffsets,
    parentLayout,
  );
}
