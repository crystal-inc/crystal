import { describe, expect, it } from 'vitest';
import {
  getPropertyDefinition,
  resolveEditDecision,
} from '../../src/nodes/propertySchema/accessors';
import { NODE_PROPERTY_SCHEMA } from '../../src/nodes/propertySchema/schema';
import type { BaseNode } from '../../src/nodes/types';
import type { ComponentLayerId } from '../../src/scene/targets';
import { bindingTargetToPropertyTarget } from '../../src/tokens/binding/targets';
import { resolveBindingEditDecision } from '../../src/tokens/binding/scoping';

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

describe('node property schema', () => {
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

  it('binds a collection item nobody has stamped yet — a freshly drawn shape', () => {
    // `referenceId` is a LAZY handle: nothing puts one on a default fill, and
    // only an edit that must name the item stamps it. Requiring an exact match
    // here rejected every shape whose fill had never been touched, which is
    // every shape as drawn — the first apply asked for the very handle it was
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
    ).toEqual({ enabled: false, reason: 'locked' });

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
