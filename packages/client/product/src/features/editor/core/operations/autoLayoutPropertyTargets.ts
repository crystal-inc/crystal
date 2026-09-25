import { componentFieldTarget } from '@repo/engine/nodes';

/** Canonical non-UI property addresses for current Auto Layout operations. */
export const AUTO_LAYOUT_PROPERTY_TARGETS = {
  flexLayout: componentFieldTarget('children', ['flexLayout']),
  flexLayoutLeaf: {
    direction: componentFieldTarget('children', ['flexLayout', 'direction']),
    sizing: {
      horizontal: componentFieldTarget('children', [
        'flexLayout',
        'sizing',
        'horizontal',
      ]),
      vertical: componentFieldTarget('children', [
        'flexLayout',
        'sizing',
        'vertical',
      ]),
    },
    alignment: {
      horizontal: componentFieldTarget('children', [
        'flexLayout',
        'alignment',
        'horizontal',
      ]),
      vertical: componentFieldTarget('children', [
        'flexLayout',
        'alignment',
        'vertical',
      ]),
    },
    distribution: {
      mode: componentFieldTarget('children', [
        'flexLayout',
        'distribution',
        'mode',
      ]),
      gap: componentFieldTarget('children', [
        'flexLayout',
        'distribution',
        'gap',
      ]),
    },
    wrap: componentFieldTarget('children', ['flexLayout', 'wrap']),
    counterAxis: {
      mode: componentFieldTarget('children', [
        'flexLayout',
        'counterAxis',
        'mode',
      ]),
      gap: componentFieldTarget('children', [
        'flexLayout',
        'counterAxis',
        'gap',
      ]),
    },
    stacking: componentFieldTarget('children', ['flexLayout', 'stacking']),
    padding: {
      top: componentFieldTarget('children', ['flexLayout', 'padding', 'top']),
      right: componentFieldTarget('children', [
        'flexLayout',
        'padding',
        'right',
      ]),
      bottom: componentFieldTarget('children', [
        'flexLayout',
        'padding',
        'bottom',
      ]),
      left: componentFieldTarget('children', ['flexLayout', 'padding', 'left']),
    },
    strokesIncludedInLayout: componentFieldTarget('children', [
      'flexLayout',
      'strokesIncludedInLayout',
    ]),
  },
  layoutChild: {
    sizing: componentFieldTarget('layoutChild', ['sizing']),
    sizingLeaf: {
      horizontal: componentFieldTarget('layoutChild', ['sizing', 'horizontal']),
      vertical: componentFieldTarget('layoutChild', ['sizing', 'vertical']),
    },
    participation: componentFieldTarget('layoutChild', ['participation']),
    bounds: componentFieldTarget('layoutChild', ['bounds']),
    boundLeaf: {
      horizontal: {
        min: componentFieldTarget('layoutChild', [
          'bounds',
          'horizontal',
          'min',
        ]),
        max: componentFieldTarget('layoutChild', [
          'bounds',
          'horizontal',
          'max',
        ]),
      },
      vertical: {
        min: componentFieldTarget('layoutChild', ['bounds', 'vertical', 'min']),
        max: componentFieldTarget('layoutChild', ['bounds', 'vertical', 'max']),
      },
    },
  },
} as const;
