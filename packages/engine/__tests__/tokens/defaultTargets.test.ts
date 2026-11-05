/**
 * `defaultTargetsForToken` answers what a LEFT click writes, and the rule it
 * answers by is: a click writes the first Property its Token type names as a
 * default and the layer actually has, and when the layer has none of them it
 * writes NOTHING.
 *
 *   sizing       → [width, height]              (both axes — the type is a size)
 *   strokeWidth  → every stroke's width         (all sides)
 *   borderRadius → [cornerRadius.all]           (writes 4 corners internally)
 *   color        → first solid fill, else stroke, else shadow colour
 *   spacing      → [gap] — and nothing at all without auto-layout
 *   text fields  → [single field]
 *
 * Right-click overrides go through the explicit `target` option on
 * `applyToken`; this helper only describes the click-without-context
 * default.
 */
import { uniformValue } from '@repo/shared';
import { createColorStop, type Fill } from '@repo/paint';
import { describe, expect, it } from 'vitest';
import { defaultTargetsForToken } from '../../src/tokens/apply';
import { createNode } from '../../src/nodes/factory';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout/defaults';
import type { BindingTarget } from '../../src/tokens/binding/targets';
import type { TokenType } from '../../src/tokens/types';

const FILL = {
  paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
  blendMode: 'normal',
} as const;
const STROKE = {
  paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
  weight: uniformValue(1),
  opacity: 1,
  visible: true,
  blendMode: 'normal',
  position: 'center',
} as const;
const GRADIENT_FILL: Fill = {
  paint: {
    type: 'linear-gradient',
    angle: 90,
    stops: [
      createColorStop({
        id: 'stop-0',
        position: 0,
        color: { r: 1, g: 0, b: 0, a: 1 },
      }),
      createColorStop({
        id: 'stop-1',
        position: 1,
        color: { r: 0, g: 0, b: 1, a: 1 },
      }),
    ],
  },
  opacity: 1,
  visible: true,
  blendMode: 'normal',
};
const DROP_SHADOW = {
  referenceId: 'effect-A',
  type: 'dropShadow',
  visible: true,
  color: { r: 0, g: 0, b: 0, a: 1 },
  offset: { x: 0, y: 2 },
  radius: 4,
  spread: 0,
} as const;

const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

describe('defaultTargetsForToken', () => {
  it('sizing fans out to width AND height', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const targets = defaultTargetsForToken(rect, 'sizing');
    expect(targets).toEqual([
      { kind: 'transform', field: 'width' },
      { kind: 'transform', field: 'height' },
    ]);
  });

  it('borderRadius defaults to a single "all" target', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    rect.components.cornerRadius = { cornerRadius: uniformValue(0) };
    const targets = defaultTargetsForToken(rect, 'borderRadius');
    expect(targets).toEqual([{ kind: 'cornerRadius', field: 'all' }]);
  });

  it('strokeWidth fans out to every stroke', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    rect.components.strokes = {
      strokes: [
        { ...STROKE, referenceId: 'stroke-A' },
        { ...STROKE, referenceId: 'stroke-B' },
      ],
    };
    const targets = defaultTargetsForToken(rect, 'strokeWidth');
    expect(targets).toEqual([
      { kind: 'stroke', strokeKey: 'stroke-A', field: 'width', itemIndex: 0 },
      { kind: 'stroke', strokeKey: 'stroke-B', field: 'width', itemIndex: 1 },
    ]);
  });

  it('color defaults to the first fill (TS parity: left-click = fill)', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    rect.components.fills = { fills: [{ ...FILL, referenceId: 'fill-A' }] };
    rect.components.strokes = {
      strokes: [{ ...STROKE, referenceId: 'stroke-A' }],
    };
    const targets = defaultTargetsForToken(rect, 'color');
    expect(targets).toEqual([
      { kind: 'fill', fillKey: 'fill-A', field: 'paint', itemIndex: 0 },
    ]);
  });

  it('returns [] when no target exists (e.g. fontSize on a non-text node)', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    expect(defaultTargetsForToken(rect, 'fontSize')).toEqual([]);
    expect(defaultTargetsForToken(rect, 'letterSpacing')).toEqual([]);
  });

  it('opacity defaults to layer opacity (any node)', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    expect(defaultTargetsForToken(rect, 'opacity')).toEqual([
      { kind: 'appearance', field: 'opacity' },
    ]);
  });
});

/**
 * One node carrying every Property at once, so the table below can be read as
 * a table instead of as seventeen fixtures. No tool draws this node, but
 * `defaultTargetsForToken` is pure over `components`, so asking it about one
 * is still a fair question — and the answers are the product's own table of
 * "where does a click on this type land".
 */
function nodeWithEveryProperty() {
  const node = createNode('text', { transform });
  node.components.fills = {
    fills: [
      { ...FILL, referenceId: 'fill-A' },
      { ...FILL, referenceId: 'fill-B' },
    ],
  };
  node.components.strokes = {
    strokes: [{ ...STROKE, referenceId: 'stroke-A' }],
  };
  node.components.effects = { effects: [{ ...DROP_SHADOW }] };
  node.components.cornerRadius = { cornerRadius: uniformValue(0) };
  node.components.children = {
    clipContent: true,
    flexLayout: { ...DEFAULT_FLEX_LAYOUT },
  };
  return node;
}

/**
 * The default each type names, on a layer that has every Property to offer.
 * Exhaustive over `TokenType`: a new type has to answer here too.
 *
 * The three composite types resolve to nothing because a composite Property
 * is not a `BindingTarget` — the composite apply path claims them before this
 * function is consulted.
 */
const DEFAULT_ON_A_LAYER_THAT_HAS_EVERYTHING: Readonly<
  Record<TokenType, readonly BindingTarget[]>
> = {
  color: [{ kind: 'fill', fillKey: 'fill-A', field: 'paint', itemIndex: 0 }],
  number: [{ kind: 'transform', field: 'width' }],
  dimension: [{ kind: 'transform', field: 'width' }],
  opacity: [{ kind: 'appearance', field: 'opacity' }],
  sizing: [
    { kind: 'transform', field: 'width' },
    { kind: 'transform', field: 'height' },
  ],
  spacing: [{ kind: 'layout', field: 'gap' }],
  borderRadius: [{ kind: 'cornerRadius', field: 'all' }],
  strokeWidth: [
    { kind: 'stroke', strokeKey: 'stroke-A', field: 'width', itemIndex: 0 },
  ],
  fontSize: [{ kind: 'text', field: 'fontSize' }],
  lineHeight: [{ kind: 'text', field: 'lineHeight' }],
  letterSpacing: [{ kind: 'text', field: 'letterSpacing' }],
  fontFamily: [{ kind: 'text', field: 'fontFamily' }],
  fontWeight: [{ kind: 'text', field: 'fontWeight' }],
  textCase: [{ kind: 'text', field: 'textCase' }],
  textDecoration: [{ kind: 'text', field: 'textDecoration' }],
  boolean: [{ kind: 'appearance-visibility' }],
  typography: [],
  effect: [],
  stroke: [],
};

describe('the default a Token type names', () => {
  it.each(Object.keys(DEFAULT_ON_A_LAYER_THAT_HAS_EVERYTHING) as TokenType[])(
    '%s lands where its type says it lands',
    (type) => {
      expect(defaultTargetsForToken(nodeWithEveryProperty(), type)).toEqual(
        DEFAULT_ON_A_LAYER_THAT_HAS_EVERYTHING[type],
      );
    },
  );
});

describe('a default that cannot be honoured writes nothing', () => {
  it('spacing on a layer with no auto-layout does not become a position', () => {
    // A spacing Token is the distance between things laid out. A plain
    // rectangle has no such distance, and its X is not a lesser version of
    // one — falling through to it would slide the shape sideways on a click
    // the user made to set a gap.
    const rect = createNode('rect', { transform });
    expect(defaultTargetsForToken(rect, 'spacing')).toEqual([]);
  });

  it('spacing on a shadowed layer does not become the shadow blur', () => {
    // The same accident wearing different clothes: a shadow's blur and offsets
    // are lengths, and they come first in collection order, so a list-order
    // fallback would blur the shadow instead of declining.
    const rect = createNode('rect', { transform });
    rect.components.effects = { effects: [{ ...DROP_SHADOW }] };
    expect(defaultTargetsForToken(rect, 'spacing')).toEqual([]);
  });

  it('spacing on an auto-layout frame still sets the gap', () => {
    const frame = createNode('frame', {
      transform,
      children: { clipContent: true, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    expect(defaultTargetsForToken(frame, 'spacing')).toEqual([
      { kind: 'layout', field: 'gap' },
    ]);
  });

  it('borderRadius on a layer with no corners writes nothing', () => {
    const ellipse = createNode('ellipse', { transform });
    expect(defaultTargetsForToken(ellipse, 'borderRadius')).toEqual([]);
  });
});

describe('colour prefers a fill, then a stroke, then a shadow', () => {
  it('skips a gradient fill and takes the next solid one', () => {
    // A gradient is not a colour slot, so the first fill offers nothing to
    // bind — but the second fill is still a fill, and a fill is still what a
    // colour Token means before a stroke is.
    const rect = createNode('rect', { transform });
    rect.components.fills = {
      fills: [
        { ...GRADIENT_FILL, referenceId: 'fill-A' },
        { ...FILL, referenceId: 'fill-B' },
      ],
    };
    rect.components.strokes = {
      strokes: [{ ...STROKE, referenceId: 'stroke-A' }],
    };
    expect(defaultTargetsForToken(rect, 'color')).toEqual([
      { kind: 'fill', fillKey: 'fill-B', field: 'paint', itemIndex: 1 },
    ]);
  });

  it('reaches the stroke once no fill is a solid colour', () => {
    const rect = createNode('rect', { transform });
    rect.components.fills = {
      fills: [{ ...GRADIENT_FILL, referenceId: 'fill-A' }],
    };
    rect.components.strokes = {
      strokes: [{ ...STROKE, referenceId: 'stroke-A' }],
    };
    expect(defaultTargetsForToken(rect, 'color')).toEqual([
      { kind: 'stroke', strokeKey: 'stroke-A', field: 'paint', itemIndex: 0 },
    ]);
  });

  it('reaches a shadow colour when the layer has no paint of its own', () => {
    const rect = createNode('rect', { transform });
    rect.components.fills = { fills: [] };
    rect.components.effects = { effects: [{ ...DROP_SHADOW }] };
    expect(defaultTargetsForToken(rect, 'color')).toEqual([
      { kind: 'effect', effectKey: 'effect-A', field: 'color', itemIndex: 0 },
    ]);
  });
});
