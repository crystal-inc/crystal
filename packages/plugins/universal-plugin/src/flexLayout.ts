export type FlexLayoutMode = 'horizontal' | 'vertical';
export type FlexPrimaryAxisAlign = 'min' | 'center' | 'max' | 'space-between' | 'space-around' | 'space-evenly';
export type FlexCrossAxisAlign = 'min' | 'center' | 'max' | 'baseline';
export type FlexContainerSizing = 'fixed' | 'hug';
export type FlexChildSizing = 'fixed' | 'hug' | 'fill';

export interface FlexLayoutConfig {
  mode: FlexLayoutMode;
  primaryAxisAlign: FlexPrimaryAxisAlign;
  crossAxisAlign: FlexCrossAxisAlign;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  gap: number;
  itemReverseZIndex: boolean;
  widthSizing: FlexContainerSizing;
  heightSizing: FlexContainerSizing;
}

export interface FlexChildLayoutConfig {
  sizingAlongPrimary: FlexChildSizing;
  sizingAlongCross: FlexChildSizing;
  isAbsolute: boolean;
  primaryGrow?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
}

export class InvalidFlexLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFlexLayoutError';
  }
}

const LAYOUT_KEYS = [
  'mode', 'primaryAxisAlign', 'crossAxisAlign',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'gap',
  'itemReverseZIndex', 'widthSizing', 'heightSizing',
] as const satisfies readonly (keyof FlexLayoutConfig)[];
const CHILD_KEYS = [
  'sizingAlongPrimary', 'sizingAlongCross', 'isAbsolute', 'primaryGrow',
  'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
] as const satisfies readonly (keyof FlexChildLayoutConfig)[];

const MODES = new Set<FlexLayoutMode>(['horizontal', 'vertical']);
const PRIMARY_ALIGNS = new Set<FlexPrimaryAxisAlign>([
  'min', 'center', 'max', 'space-between', 'space-around', 'space-evenly',
]);
const CROSS_ALIGNS = new Set<FlexCrossAxisAlign>(['min', 'center', 'max', 'baseline']);
const CONTAINER_SIZING = new Set<FlexContainerSizing>(['fixed', 'hug']);
const CHILD_SIZING = new Set<FlexChildSizing>(['fixed', 'hug', 'fill']);

const DEFAULT_LAYOUT: FlexLayoutConfig = {
  mode: 'vertical',
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  gap: 0,
  itemReverseZIndex: false,
  widthSizing: 'hug',
  heightSizing: 'hug',
};

const DEFAULT_CHILD: FlexChildLayoutConfig = {
  sizingAlongPrimary: 'fixed',
  sizingAlongCross: 'fixed',
  isAbsolute: false,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function assertExactKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[]): void {
  const keys = Object.keys(value);
  if (keys.some((key) => !allowed.includes(key))) throw new InvalidFlexLayoutError('layout contains an unknown field');
  // `Object.hasOwn` rather than `in`: `value` is a config object a plugin author
  // supplied, and `in` would accept a config that is MISSING a required field
  // whenever that field happens to name an `Object.prototype` member.
  if (required.some((key) => !Object.hasOwn(value, key)))
    throw new InvalidFlexLayoutError('layout is missing a required field');
}

export function assertValidFlexLayout(value: unknown): asserts value is FlexLayoutConfig {
  if (!isRecord(value)) throw new InvalidFlexLayoutError('flex layout must be an object');
  assertExactKeys(value, LAYOUT_KEYS, LAYOUT_KEYS);
  if (!MODES.has(value.mode as FlexLayoutMode)) throw new InvalidFlexLayoutError('unknown flex layout mode');
  if (!PRIMARY_ALIGNS.has(value.primaryAxisAlign as FlexPrimaryAxisAlign)) {
    throw new InvalidFlexLayoutError('unknown primary-axis alignment');
  }
  if (!CROSS_ALIGNS.has(value.crossAxisAlign as FlexCrossAxisAlign)) {
    throw new InvalidFlexLayoutError('unknown cross-axis alignment');
  }
  if (value.crossAxisAlign === 'baseline' && value.mode !== 'horizontal') {
    throw new InvalidFlexLayoutError('baseline alignment requires horizontal layout');
  }
  for (const key of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'gap'] as const) {
    if (!isFiniteNonNegative(value[key])) throw new InvalidFlexLayoutError(`${key} must be a finite non-negative number`);
  }
  if (typeof value.itemReverseZIndex !== 'boolean') throw new InvalidFlexLayoutError('itemReverseZIndex must be boolean');
  if (!CONTAINER_SIZING.has(value.widthSizing as FlexContainerSizing)) {
    throw new InvalidFlexLayoutError('unknown width sizing');
  }
  if (!CONTAINER_SIZING.has(value.heightSizing as FlexContainerSizing)) {
    throw new InvalidFlexLayoutError('unknown height sizing');
  }
}

export function assertValidFlexChildLayout(value: unknown): asserts value is FlexChildLayoutConfig {
  if (!isRecord(value)) throw new InvalidFlexLayoutError('flex child layout must be an object');
  assertExactKeys(value, CHILD_KEYS, ['sizingAlongPrimary', 'sizingAlongCross', 'isAbsolute']);
  if (!CHILD_SIZING.has(value.sizingAlongPrimary as FlexChildSizing)) {
    throw new InvalidFlexLayoutError('unknown primary-axis child sizing');
  }
  if (!CHILD_SIZING.has(value.sizingAlongCross as FlexChildSizing)) {
    throw new InvalidFlexLayoutError('unknown cross-axis child sizing');
  }
  if (typeof value.isAbsolute !== 'boolean') throw new InvalidFlexLayoutError('isAbsolute must be boolean');
  if (value.primaryGrow !== undefined) {
    if (!isFiniteNonNegative(value.primaryGrow)) throw new InvalidFlexLayoutError('primaryGrow must be finite and non-negative');
    if (value.sizingAlongPrimary !== 'fill') throw new InvalidFlexLayoutError('primaryGrow requires fill primary sizing');
  }
  for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'] as const) {
    if (value[key] !== undefined && !isFiniteNonNegative(value[key])) {
      throw new InvalidFlexLayoutError(`${key} must be a finite non-negative number`);
    }
  }
  if (isFiniteNonNegative(value.minWidth) && isFiniteNonNegative(value.maxWidth) && value.minWidth > value.maxWidth) {
    throw new InvalidFlexLayoutError('minWidth must not exceed maxWidth');
  }
  if (isFiniteNonNegative(value.minHeight) && isFiniteNonNegative(value.maxHeight) && value.minHeight > value.maxHeight) {
    throw new InvalidFlexLayoutError('minHeight must not exceed maxHeight');
  }
}

export function flexLayout(overrides: Partial<FlexLayoutConfig> = {}): FlexLayoutConfig {
  const value = { ...DEFAULT_LAYOUT, ...overrides };
  assertValidFlexLayout(value);
  return value;
}

export function flexChildLayout(overrides: Partial<FlexChildLayoutConfig> = {}): FlexChildLayoutConfig {
  const value = { ...DEFAULT_CHILD, ...overrides };
  assertValidFlexChildLayout(value);
  return value;
}
