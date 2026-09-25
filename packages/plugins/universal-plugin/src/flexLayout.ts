export type FlexDirection = 'horizontal' | 'vertical';
export type FlexAlignment = 'start' | 'center' | 'end' | 'baseline';
export type FlexDistribution = 'packed' | 'between' | 'around' | 'evenly';
export type FlexContainerSizing = 'fixed' | 'hug';
export type FlexChildSizing = 'fixed' | 'hug' | 'fill';
export type FlexParticipation = 'flow' | 'absolute';

export interface FlexLayoutConfig {
  direction: FlexDirection;
  sizing: { horizontal: FlexContainerSizing; vertical: FlexContainerSizing };
  alignment: { horizontal: FlexAlignment; vertical: FlexAlignment };
  distribution: { mode: FlexDistribution; gap: number };
  wrap: boolean;
  counterAxis: { mode: 'auto' | 'space-between'; gap?: number };
  stacking: 'last-on-top' | 'first-on-top';
  padding: { top: number; right: number; bottom: number; left: number };
  strokesIncludedInLayout: boolean;
}

export interface FlexChildLayoutConfig {
  sizing: { horizontal: FlexChildSizing; vertical: FlexChildSizing };
  participation: FlexParticipation;
  bounds: {
    horizontal: { min?: number; max?: number };
    vertical: { min?: number; max?: number };
  };
}

export class InvalidFlexLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFlexLayoutError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const finiteNonNegative = (value: unknown): value is number =>
  finite(value) && value >= 0;

function exact(
  value: Record<string, unknown>,
  keys: readonly string[],
  label: string,
): void {
  const actual = Object.keys(value);
  if (
    actual.some((key) => !keys.includes(key)) ||
    keys.some((key) => !(key in value))
  ) {
    throw new InvalidFlexLayoutError(
      `${label} fields do not match the current contract`,
    );
  }
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value))
    throw new InvalidFlexLayoutError(`${label} must be an object`);
  return value;
}

export function assertValidFlexLayout(
  value: unknown,
): asserts value is FlexLayoutConfig {
  const layout = record(value, 'flex layout');
  exact(
    layout,
    [
      'direction',
      'sizing',
      'alignment',
      'distribution',
      'wrap',
      'counterAxis',
      'stacking',
      'padding',
      'strokesIncludedInLayout',
    ],
    'flex layout',
  );
  if (layout.direction !== 'horizontal' && layout.direction !== 'vertical')
    throw new InvalidFlexLayoutError('unknown flex direction');
  const sizing = record(layout.sizing, 'sizing');
  exact(sizing, ['horizontal', 'vertical'], 'sizing');
  if (
    !['fixed', 'hug'].includes(String(sizing.horizontal)) ||
    !['fixed', 'hug'].includes(String(sizing.vertical))
  )
    throw new InvalidFlexLayoutError('unknown container sizing');
  const alignment = record(layout.alignment, 'alignment');
  exact(alignment, ['horizontal', 'vertical'], 'alignment');
  const alignments = ['start', 'center', 'end', 'baseline'];
  if (
    !alignments.includes(String(alignment.horizontal)) ||
    !alignments.includes(String(alignment.vertical))
  )
    throw new InvalidFlexLayoutError('unknown alignment');
  if (
    alignment.horizontal === 'baseline' ||
    (alignment.vertical === 'baseline' && layout.direction !== 'horizontal')
  )
    throw new InvalidFlexLayoutError(
      'baseline requires vertical alignment in a horizontal layout',
    );
  const distribution = record(layout.distribution, 'distribution');
  exact(distribution, ['mode', 'gap'], 'distribution');
  if (
    !['packed', 'between', 'around', 'evenly'].includes(
      String(distribution.mode),
    )
  )
    throw new InvalidFlexLayoutError('unknown distribution');
  if (!finite(distribution.gap))
    throw new InvalidFlexLayoutError('gap must be finite');
  if (
    typeof layout.wrap !== 'boolean' ||
    (layout.wrap && layout.direction !== 'horizontal')
  )
    throw new InvalidFlexLayoutError(
      'wrap is supported only for horizontal layout',
    );
  const counterAxis = record(layout.counterAxis, 'counterAxis');
  if (
    Object.keys(counterAxis).some((key) => key !== 'mode' && key !== 'gap') ||
    !('mode' in counterAxis)
  )
    throw new InvalidFlexLayoutError('invalid counter axis');
  if (counterAxis.mode !== 'auto' && counterAxis.mode !== 'space-between')
    throw new InvalidFlexLayoutError('unknown counter-axis mode');
  if (counterAxis.gap !== undefined && !finite(counterAxis.gap))
    throw new InvalidFlexLayoutError('counter-axis gap must be finite');
  if (layout.stacking !== 'last-on-top' && layout.stacking !== 'first-on-top')
    throw new InvalidFlexLayoutError('unknown stacking');
  const padding = record(layout.padding, 'padding');
  exact(padding, ['top', 'right', 'bottom', 'left'], 'padding');
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    if (!finiteNonNegative(padding[side]))
      throw new InvalidFlexLayoutError(
        `padding.${side} must be finite and non-negative`,
      );
  }
  if (typeof layout.strokesIncludedInLayout !== 'boolean')
    throw new InvalidFlexLayoutError('strokesIncludedInLayout must be boolean');
}

export function assertValidFlexChildLayout(
  value: unknown,
): asserts value is FlexChildLayoutConfig {
  const item = record(value, 'flex child layout');
  exact(item, ['sizing', 'participation', 'bounds'], 'flex child layout');
  const sizing = record(item.sizing, 'child sizing');
  exact(sizing, ['horizontal', 'vertical'], 'child sizing');
  for (const axis of ['horizontal', 'vertical'] as const) {
    if (!['fixed', 'hug', 'fill'].includes(String(sizing[axis])))
      throw new InvalidFlexLayoutError(`unknown ${axis} child sizing`);
  }
  if (item.participation !== 'flow' && item.participation !== 'absolute')
    throw new InvalidFlexLayoutError('unknown child participation');
  const bounds = record(item.bounds, 'bounds');
  exact(bounds, ['horizontal', 'vertical'], 'bounds');
  for (const axis of ['horizontal', 'vertical'] as const) {
    const axisBounds = record(bounds[axis], `${axis} bounds`);
    if (Object.keys(axisBounds).some((key) => key !== 'min' && key !== 'max'))
      throw new InvalidFlexLayoutError(`unknown ${axis} bound`);
    if (axisBounds.min !== undefined && !finiteNonNegative(axisBounds.min))
      throw new InvalidFlexLayoutError(
        `${axis} min must be finite and non-negative`,
      );
    if (axisBounds.max !== undefined && !finiteNonNegative(axisBounds.max))
      throw new InvalidFlexLayoutError(
        `${axis} max must be finite and non-negative`,
      );
    if (
      typeof axisBounds.min === 'number' &&
      typeof axisBounds.max === 'number' &&
      axisBounds.min > axisBounds.max
    )
      throw new InvalidFlexLayoutError(`${axis} min must not exceed max`);
  }
}

const DEFAULT_LAYOUT: FlexLayoutConfig = {
  direction: 'vertical',
  sizing: { horizontal: 'hug', vertical: 'hug' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 0 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
  strokesIncludedInLayout: true,
};

const DEFAULT_CHILD: FlexChildLayoutConfig = {
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  participation: 'flow',
  bounds: { horizontal: {}, vertical: {} },
};

export function flexLayout(
  overrides: Partial<FlexLayoutConfig> = {},
): FlexLayoutConfig {
  const value = { ...DEFAULT_LAYOUT, ...overrides };
  assertValidFlexLayout(value);
  return value;
}

export function flexChildLayout(
  overrides: Partial<FlexChildLayoutConfig> = {},
): FlexChildLayoutConfig {
  const value = { ...DEFAULT_CHILD, ...overrides };
  assertValidFlexChildLayout(value);
  return value;
}
