import type { Bounds } from '../geometry/types';
import { DEFAULT_FLEX_LAYOUT } from './defaults';
import type { FlexDirection, FlexLayout } from './flex/types';

function inferredDirection(
  bounds: readonly Bounds[],
  preferredDirection?: FlexDirection,
): FlexDirection {
  if (preferredDirection) return preferredDirection;
  const spreadX =
    Math.max(...bounds.map((b) => b.x + b.width)) -
    Math.min(...bounds.map((b) => b.x));
  const spreadY =
    Math.max(...bounds.map((b) => b.y + b.height)) -
    Math.min(...bounds.map((b) => b.y));
  return spreadX >= spreadY ? 'horizontal' : 'vertical';
}

// Exact construction provenance; no derived geometry/configuration is retained.
const inferredLayouts = new WeakMap<FlexLayout, readonly object[]>();

function ownInferredLayout(layout: FlexLayout): FlexLayout {
  inferredLayouts.set(layout, [
    layout.sizing,
    layout.alignment,
    layout.distribution,
    layout.counterAxis,
    layout.padding,
  ]);
  return layout;
}

/** A fresh scalar snapshot; unknown replacements/accessors keep the general path. */
export function snapshotInferredFlexLayout(
  value: FlexLayout,
): FlexLayout | undefined {
  const nested = inferredLayouts.get(value);
  if (!nested) return undefined;
  const copy = <Value extends object>(record: Value): Value | undefined => {
    if (Object.getPrototypeOf(record) !== Object.prototype) return undefined;
    const properties = Object.getOwnPropertyDescriptors(record);
    if (
      Reflect.ownKeys(properties).some(
        (key) =>
          typeof key !== 'string' ||
          !('value' in properties[key as keyof Value]!),
      )
    )
      return undefined;
    const writable = Object.fromEntries(
      Object.entries(properties).map(([key, descriptor]) => [
        key,
        { ...descriptor, configurable: true, writable: true },
      ]),
    );
    return Object.defineProperties({}, writable) as Value;
  };
  const layout = copy(value);
  if (!layout) return undefined;
  const keys = [
    'sizing',
    'alignment',
    'distribution',
    'counterAxis',
    'padding',
  ] as const;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (layout[key] !== nested[i]) return undefined;
    const snapshot = copy(nested[i]!);
    if (!snapshot) return undefined;
    Object.defineProperty(layout, key, {
      value: snapshot,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return layout;
}

/** Infer the sole current Flex configuration for create/re-enable operations. */
export function inferCurrentLayoutFromBounds(
  bounds: readonly Bounds[],
  container?: Bounds,
  preferredDirection?: FlexDirection,
): FlexLayout {
  if (bounds.length === 0) {
    return ownInferredLayout({
      ...DEFAULT_FLEX_LAYOUT,
      direction: preferredDirection ?? 'horizontal',
      sizing: { ...DEFAULT_FLEX_LAYOUT.sizing },
      alignment: { ...DEFAULT_FLEX_LAYOUT.alignment },
      distribution: { ...DEFAULT_FLEX_LAYOUT.distribution },
      counterAxis: { ...DEFAULT_FLEX_LAYOUT.counterAxis },
      padding: { ...DEFAULT_FLEX_LAYOUT.padding },
    });
  }
  const direction = inferredDirection(bounds, preferredDirection);
  const sorted = [...bounds].sort((a, b) =>
    direction === 'horizontal' ? a.x - b.x : a.y - b.y,
  );
  let totalGap = 0;
  let gapCount = 0;
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;
    const gap =
      direction === 'horizontal'
        ? current.x - (previous.x + previous.width)
        : current.y - (previous.y + previous.height);
    if (gap >= 0) {
      totalGap += gap;
      gapCount += 1;
    }
  }
  let horizontalPadding = 0;
  let verticalPadding = 0;
  if (container) {
    const minX = Math.min(...bounds.map((b) => b.x));
    const maxX = Math.max(...bounds.map((b) => b.x + b.width));
    const minY = Math.min(...bounds.map((b) => b.y));
    const maxY = Math.max(...bounds.map((b) => b.y + b.height));
    horizontalPadding = Math.max(
      0,
      Math.min(minX - container.x, container.x + container.width - maxX),
    );
    verticalPadding = Math.max(
      0,
      Math.min(minY - container.y, container.y + container.height - maxY),
    );
  }
  return ownInferredLayout({
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'hug', vertical: 'hug' },
    alignment: { horizontal: 'start', vertical: 'start' },
    distribution: {
      mode: 'packed',
      gap: gapCount === 0 ? 0 : Math.round(totalGap / gapCount),
    },
    counterAxis: { mode: 'auto' },
    padding: {
      top: verticalPadding,
      right: horizontalPadding,
      bottom: verticalPadding,
      left: horizontalPadding,
    },
  });
}

export function sortByPrimaryAxis<T>(
  items: readonly T[],
  getBounds: (item: T) => Bounds,
  direction: FlexDirection,
): T[] {
  return [...items].sort((a, b) => {
    const left = getBounds(a);
    const right = getBounds(b);
    return direction === 'horizontal' ? left.x - right.x : left.y - right.y;
  });
}
