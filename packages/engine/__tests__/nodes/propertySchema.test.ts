import fc from 'fast-check';
import type {
  EditDecision,
  EditTargetContext,
  PropertyTarget,
} from '../../src/nodes/propertySchema/types';
import { describe, expect, it } from 'vitest';
import {
  componentFieldTarget,
  getPropertyDefinition,
  resolveEditDecision,
  resolvePropertyAvailability,
  preparePropertyAvailability,
} from '../../src/nodes/propertySchema/accessors';
import { NODE_PROPERTY_SCHEMA } from '../../src/nodes/propertySchema/schema';
import type { BaseNode } from '../../src/nodes/types';
import type { ComponentLayerId } from '../../src/scene/targets';
import { bindingTargetToPropertyTarget } from '../../src/tokens/binding/targets';
import { resolveBindingEditDecision } from '../../src/tokens/binding/scoping';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';

const layerId = (value: string): ComponentLayerId => value as ComponentLayerId;

function node(components: Partial<BaseNode['components']> = {}): BaseNode {
  return {
    id: 'source-layer',
    type: 'rect',
    name: 'Layer',
    parentId: null,
    components: {
      transform: {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        rotation: 0,
      },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      ...components,
    },
  };
}

const realTarget = {
  kind: 'node',
  nodeId: 'source-layer',
} as const;
const instanceLayerTarget = {
  kind: 'instance-layer',
  instanceId: 'instance-1',
  layerPath: [layerId('label')],
} as const;
const width = {
  kind: 'component-field',
  component: 'transform',
  path: ['width'],
} as const;
const fillPaint = {
  kind: 'collection-item-field',
  component: 'fills',
  itemId: 'fill-1',
  field: 'paint',
} as const;
describe('program effect items', () => {
  const programEffectNode = () =>
    node({
      effects: {
        effects: [
          {
            type: 'program',
            programId: 'p',
            inputs: {},
            visible: true,
            referenceId: 'fx',
          },
        ],
      },
    });
  const field = (name: string) =>
    ({
      kind: 'collection-item-field',
      component: 'effects',
      itemId: 'fx',
      field: name,
    }) as unknown as PropertyTarget;

  it('supports only visible on a program effect, not built-in fields', () => {
    const targets = [{ target: realTarget, node: programEffectNode() }];
    expect(
      resolvePropertyAvailability({ property: field('radius'), targets })
        .supported,
    ).toBe(false);
    expect(
      resolvePropertyAvailability({ property: field('color'), targets })
        .supported,
    ).toBe(false);
    expect(
      resolvePropertyAvailability({ property: field('visible'), targets })
        .supported,
    ).toBe(true);
  });
});

const FLEX_LAYOUT_INSTANCE_AUTHORITY = [
  {
    property: componentFieldTarget('children', ['flexLayout', 'direction']),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'sizing',
      'horizontal',
    ]),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'sizing',
      'vertical',
    ]),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'alignment',
      'horizontal',
    ]),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'alignment',
      'vertical',
    ]),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'distribution',
      'mode',
    ]),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'distribution',
      'gap',
    ]),
    enabled: true,
  },
  {
    property: componentFieldTarget('children', ['flexLayout', 'wrap']),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'counterAxis',
      'mode',
    ]),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'counterAxis',
      'gap',
    ]),
    enabled: true,
  },
  {
    property: componentFieldTarget('children', ['flexLayout', 'stacking']),
    enabled: false,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'padding',
      'top',
    ]),
    enabled: true,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'padding',
      'right',
    ]),
    enabled: true,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'padding',
      'bottom',
    ]),
    enabled: true,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'padding',
      'left',
    ]),
    enabled: true,
  },
  {
    property: componentFieldTarget('children', [
      'flexLayout',
      'strokesIncludedInLayout',
    ]),
    enabled: false,
  },
] as const;

describe('node property schema', () => {
  it('resolves a property definition once for a whole selection', () => {
    let reads = 0;
    const property = {
      kind: 'component-field',
      component: 'transform',
      get path() {
        reads += 1;
        return ['width'] as const;
      },
    } as const;
    const targets = Array.from({ length: 100 }, () => ({
      target: realTarget,
      node: node(),
    }));
    expect(resolveEditDecision({ property, targets })).toEqual({
      enabled: true,
    });
    expect(reads).toBe(1);
  });

  it('preserves support and restriction precedence across mixed selections', () => {
    const properties: readonly PropertyTarget[] = [
      width,
      fillPaint,
      { kind: 'component-field', component: 'fills', path: ['fills'] },
      { kind: 'component-field', component: 'appearance', path: ['locked'] },
      { kind: 'text-field', field: 'content' },
    ];
    fc.assert(
      fc.property(
        fc.constantFrom(...properties),
        fc.array(
          fc.record({
            kind: fc.constantFrom('rect', 'line', 'frame', 'text'),
            locked: fc.boolean(),
            readOnly: fc.boolean(),
            virtual: fc.boolean(),
            fill: fc.boolean(),
          }),
          { maxLength: 30 },
        ),
        (property, specs) => {
          const targets: EditTargetContext[] = specs.map((spec) => {
            const value = node();
            value.type = spec.kind;
            value.components.appearance.locked = spec.locked;
            if (spec.fill)
              value.components.fills = {
                fills: [
                  {
                    referenceId: 'fill-1',
                    paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
                    opacity: 1,
                    visible: true,
                  },
                ],
              };
            return {
              node: value,
              target: spec.virtual ? instanceLayerTarget : realTarget,
              readOnly: spec.readOnly,
            };
          });
          // Frozen aggregation contract: independent single-target decisions,
          // followed by the previous all-enabled / distinct-reasons rule.
          const singles = targets.map((target) =>
            resolveEditDecision({ property, targets: [target] }),
          );
          const reasons = new Set(
            singles.map((d) => (d.enabled ? 'enabled' : d.reason)),
          );
          const expected: EditDecision =
            singles.length === 0
              ? { enabled: false, reason: 'unsupported' }
              : singles.every((d) => d.enabled)
                ? { enabled: true }
                : reasons.size > 1
                  ? { enabled: false, reason: 'mixed-selection' }
                  : singles[0]!;
          const supported =
            singles.length > 0 &&
            singles.every((d) => d.enabled || d.reason !== 'unsupported');
          expect(resolveEditDecision({ property, targets })).toEqual(expected);
          expect(resolvePropertyAvailability({ property, targets })).toEqual({
            supported,
            decision: expected,
          });
          expect(
            resolvePropertyAvailability({
              property,
              targets: [...targets].reverse(),
            }),
          ).toEqual({ supported, decision: expected });
        },
      ),
      { seed: 20260910, numRuns: 300 },
    );
  });

  it('classifies resize and content-driven sizing with their full capability requirements', () => {
    expect(
      getPropertyDefinition({
        kind: 'component-field',
        component: 'transform',
        path: ['width'],
      }).capabilities,
    ).toEqual(['resize']);
    expect(
      getPropertyDefinition({
        kind: 'component-field',
        component: 'text',
        path: ['autoResize'],
      }).capabilities,
    ).toEqual(['content', 'resize']);
  });

  it('classifies component-system metadata as internal rather than editable', () => {
    expect(NODE_PROPERTY_SCHEMA.componentVariant.fields.coordinates.kind).toBe(
      'internal',
    );
    expect(NODE_PROPERTY_SCHEMA.componentLayer.fields.id.kind).toBe('internal');
    expect(NODE_PROPERTY_SCHEMA.valueSources.fields.sources.kind).toBe(
      'internal',
    );
  });

  it('keeps current Flex binding identity on exact leaves, not aggregates', () => {
    expect(NODE_PROPERTY_SCHEMA.children.fields.flexLayout).toMatchObject({
      bindable: false,
    });
    expect(NODE_PROPERTY_SCHEMA.layoutChild.fields.bounds).toMatchObject({
      bindable: false,
    });
  });

  it('intersects base support with the single instance-layer capability profile', () => {
    const fill = {
      referenceId: 'fill-1',
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    } as const;
    const styledNode = node({ fills: { fills: [fill] } });

    expect(
      resolveEditDecision({
        property: width,
        targets: [{ target: realTarget, node: styledNode }],
      }),
    ).toEqual({ enabled: true });
    expect(
      resolveEditDecision({
        property: width,
        targets: [{ target: instanceLayerTarget, node: styledNode }],
      }),
    ).toEqual({ enabled: false, reason: 'restricted-by-instance' });
    expect(
      resolveEditDecision({
        property: fillPaint,
        targets: [{ target: instanceLayerTarget, node: styledNode }],
      }),
    ).toEqual({ enabled: true });
  });

  it.each(['layer', 'root'] as const)(
    '[AL-PROBE-093] allows exactly the six occurrence-owned layout scalars across all sixteen instance Flex leaves (%s)',
    (kind) => {
      const layoutNode = {
        ...node({
          children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
          ...(kind === 'root'
            ? { instance: { componentSetId: 'set', variantId: 'variant' } }
            : {}),
        }),
        type: 'frame' as const,
      };

      for (const { property, enabled } of FLEX_LAYOUT_INSTANCE_AUTHORITY) {
        expect(
          resolveEditDecision({
            property,
            targets: [
              {
                target: kind === 'root' ? realTarget : instanceLayerTarget,
                node: layoutNode,
              },
            ],
          }),
          property.path.join('.'),
        ).toEqual(
          enabled
            ? { enabled: true }
            : { enabled: false, reason: 'restricted-by-instance' },
        );
      }
    },
  );

  it('keeps root layout authority in prepared mixed selections without restricting root transforms', () => {
    const plain = {
      ...node({
        children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      type: 'frame' as const,
    };
    const instance = {
      ...plain,
      components: {
        ...plain.components,
        instance: { componentSetId: 'set', variantId: 'variant' },
      },
    };
    const direction = componentFieldTarget('children', [
      'flexLayout',
      'direction',
    ]);
    const targets = [
      { target: realTarget, node: plain },
      { target: realTarget, node: instance },
    ];
    expect(preparePropertyAvailability(targets)(direction).decision).toEqual({
      enabled: false,
      reason: 'mixed-selection',
    });
    for (const property of [
      componentFieldTarget('children', ['flexLayout']),
      componentFieldTarget('children', ['clipContent']),
    ]) {
      expect(
        resolveEditDecision({
          property,
          targets: [{ target: realTarget, node: instance }],
        }),
      ).toEqual({ enabled: false, reason: 'restricted-by-instance' });
    }
    expect(
      resolveEditDecision({
        property: width,
        targets: [{ target: realTarget, node: instance }],
      }),
    ).toEqual({ enabled: true });
  });

  it('binds a collection item nobody has stamped yet: a freshly drawn shape', () => {
    // `referenceId` is a LAZY handle: nothing puts one on a default fill, and
    // only an edit that must name the item stamps it. Requiring an exact match
    // here rejected every shape whose fill had never been touched, which is
    // every shape as drawn: the first apply asked for the very handle it was
    // about to create.
    const unstamped = {
      paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
      opacity: 1,
      visible: true,
    } as const;

    expect(
      resolveEditDecision({
        property: fillPaint,
        targets: [
          { target: realTarget, node: node({ fills: { fills: [unstamped] } }) },
        ],
      }),
    ).toEqual({ enabled: true });
  });

  it('refuses to guess which of two unstamped items was meant', () => {
    // The fallback is safe only while it is unambiguous. With two candidates
    // and no handle to tell them apart, binding one at random would silently
    // paint the wrong fill.
    const unstamped = {
      paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
      opacity: 1,
      visible: true,
    } as const;

    expect(
      resolveEditDecision({
        property: fillPaint,
        targets: [
          {
            target: realTarget,
            node: node({ fills: { fills: [unstamped, unstamped] } }),
          },
        ],
      }),
    ).toEqual({ enabled: false, reason: 'unsupported' });
  });

  it('supports creating a whole optional collection without inventing a missing item', () => {
    const unpainted = node();
    const wholeFill = {
      kind: 'component-field',
      component: 'fills',
      path: ['fills'],
    } as const;

    expect(
      resolveEditDecision({
        property: wholeFill,
        targets: [{ target: realTarget, node: unpainted }],
      }),
    ).toEqual({ enabled: true });
    expect(
      resolveEditDecision({
        property: fillPaint,
        targets: [{ target: realTarget, node: unpainted }],
      }),
    ).toEqual({ enabled: false, reason: 'unsupported' });
  });

  it('distinguishes unsupported and runtime restrictions from mixed selection', () => {
    expect(
      resolveEditDecision({
        property: fillPaint,
        targets: [{ target: realTarget, node: node() }],
      }),
    ).toEqual({ enabled: false, reason: 'unsupported' });
    expect(
      resolveEditDecision({
        property: width,
        targets: [
          { target: realTarget, node: node() },
          { target: instanceLayerTarget, node: node() },
        ],
      }),
    ).toEqual({ enabled: false, reason: 'mixed-selection' });
    expect(
      resolveEditDecision({
        property: width,
        targets: [{ target: realTarget, node: node(), readOnly: true }],
      }),
    ).toEqual({ enabled: false, reason: 'read-only' });
    expect(
      resolveEditDecision({
        property: width,
        targets: [
          {
            target: realTarget,
            node: node({
              appearance: {
                opacity: 1,
                visible: true,
                locked: true,
                blendMode: 'normal',
              },
            }),
          },
        ],
      }),
      // A lock protects the layer on the canvas only; a property edit is
      // deliberate and goes through.
    ).toEqual({ enabled: true });

    expect(
      resolveEditDecision({
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['locked'],
        },
        targets: [
          {
            target: realTarget,
            node: node({
              appearance: {
                opacity: 1,
                visible: true,
                locked: true,
                blendMode: 'normal',
              },
            }),
          },
        ],
      }),
    ).toEqual({ enabled: true });
  });

  it('projects bindings onto the same property decision without changing stable binding identity', () => {
    const fill = {
      referenceId: 'fill-1',
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    } as const;
    const styledNode = node({ fills: { fills: [fill] } });

    expect(
      bindingTargetToPropertyTarget({ kind: 'transform', field: 'width' }),
    ).toEqual(width);
    expect(
      bindingTargetToPropertyTarget({
        kind: 'fill',
        fillKey: 'fill-1',
        field: 'paint',
      }),
    ).toEqual(fillPaint);
    expect(
      resolveBindingEditDecision({ kind: 'transform', field: 'width' }, [
        { target: instanceLayerTarget, node: styledNode },
      ]),
    ).toEqual({ enabled: false, reason: 'restricted-by-instance' });
    expect(
      resolveBindingEditDecision(
        { kind: 'fill', fillKey: 'fill-1', field: 'paint' },
        [{ target: instanceLayerTarget, node: styledNode }],
      ),
    ).toEqual({ enabled: true });
  });

  it('keeps nested effect bindings addressed to the exact underlying field', () => {
    const effectNode = node({
      effects: {
        effects: [
          {
            referenceId: 'effect-1',
            type: 'dropShadow',
            visible: true,
            color: { r: 0, g: 0, b: 0, a: 1 },
            offset: { x: 4, y: 8 },
            radius: 12,
          },
        ],
      },
    });

    expect(
      bindingTargetToPropertyTarget({
        kind: 'effect',
        effectKey: 'effect-1',
        field: 'offsetX',
      }),
    ).toEqual({
      kind: 'collection-item-field',
      component: 'effects',
      itemId: 'effect-1',
      field: 'offset',
      subField: 'x',
    });
    expect(
      resolveBindingEditDecision(
        {
          kind: 'effect',
          effectKey: 'effect-1',
          field: 'offsetX',
        },
        [{ target: instanceLayerTarget, node: effectNode }],
      ),
    ).toEqual({ enabled: true });
  });
});
