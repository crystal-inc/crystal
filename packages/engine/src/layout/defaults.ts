import type { FlexItemLayout, FlexLayout } from './flex/types';

/** Current Figma Design creation defaults measured by the conformance probes. */
export const DEFAULT_FLEX_LAYOUT: FlexLayout = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'hug', vertical: 'hug' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 10 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 10, right: 10, bottom: 10, left: 10 },
  strokesIncludedInLayout: true,
};

/** Canonical state materialized by the first per-child layout edit. */
export const DEFAULT_FLEX_ITEM_LAYOUT: FlexItemLayout = {
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  participation: 'flow',
  bounds: { horizontal: {}, vertical: {} },
};
