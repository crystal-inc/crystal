import * as shared from '@repo/shared';
import { describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import { componentLayerId, type ComponentIndexReader } from '../../src/scene';
import {
  buildTextDocFragment,
  captureTextRange,
  textFragmentToPmJson,
  type SubPath,
} from '../../src/nodes';
import { propertyTargetToBindingTarget } from '../../src/tokens/binding/targets';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';
import {
  editIntentKey,
  planEditIntent,
  planEditIntents,
} from '../../src/operations';

const PAGE_ID = 'page';

const emptyComponents: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

describe('semantic edit intent planning', () => {
  it('detaches one effect style on a manual kind change and removes inactive materialized fields', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', {
      effects: {
        effects: [
          { referenceId: 'first', type: 'blur', radius: 1, visible: true },
          {
            referenceId: 'second',
            type: 'dropShadow',
            radius: 4,
            visible: false,
            color: { r: 0, g: 0, b: 0, a: 1 },
            offset: { x: 1, y: 2 },
            spread: 3,
          },
        ],
      },
      valueSources: {
        sources: {
          'effect:first:radius': {
            source: '{effects.first}',
            subField: 'radius',
          },
          'effect:second:type': {
            source: '{effects.second}',
            subField: 'type',
          },
          'effect:second:radius': {
            source: '{effects.second}',
            subField: 'radius',
          },
          'effect:second:color': {
            source: '{effects.second}',
            subField: 'color',
          },
        },
      },
    });
    node.id = 'effects';
    graph.addNode(node);
    const result = planEditIntents(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      [
        {
          kind: 'update-collection-item',
          target: { kind: 'node', nodeId: node.id },
          collection: 'effects',
          itemId: 'second',
          changes: { type: 'blur', radius: 5 },
        },
      ],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.plans
        .filter((plan) => plan.intent.kind === 'clear-binding')
        .map((plan) =>
          plan.intent.kind === 'clear-binding' ? plan.intent.binding : null,
        ),
    ).toEqual([
      { kind: 'effect', effectKey: 'second', field: 'type' },
      { kind: 'effect', effectKey: 'second', field: 'radius' },
      { kind: 'effect', effectKey: 'second', field: 'color' },
    ]);
    const updated =
      result.plans.at(-1)!.effectiveNode.components.effects!.effects;
    expect(updated[1]).toEqual({
      referenceId: 'second',
      type: 'blur',
      radius: 5,
      visible: false,
    });
    expect(
      result.plans.at(-1)!.effectiveNode.components.valueSources?.sources,
    ).toEqual({
      'effect:first:radius': { source: '{effects.first}', subField: 'radius' },
    });
  });

  it('detaches only the manually changed effect field within the same kind', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', {
      effects: {
        effects: [
          { referenceId: 'effect', type: 'blur', radius: 4, visible: true },
        ],
      },
      valueSources: {
        sources: {
          'effect:effect:type': { source: '{effects.card}', subField: 'type' },
          'effect:effect:radius': {
            source: '{effects.card}',
            subField: 'radius',
          },
        },
      },
    });
    node.id = 'effects';
    graph.addNode(node);
    const result = planEditIntents(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      [
        {
          kind: 'update-collection-item',
          target: { kind: 'node', nodeId: node.id },
          collection: 'effects',
          itemId: 'effect',
          changes: { radius: 9 },
        },
      ],
    );
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(
        result.plans
          .filter((plan) => plan.intent.kind === 'clear-binding')
          .map((plan) =>
            plan.intent.kind === 'clear-binding' ? plan.intent.binding : null,
          ),
      ).toEqual([{ kind: 'effect', effectKey: 'effect', field: 'radius' }]);
  });

  it('writes visually equal range Fill lists when their authored item identities change', () => {
    const graph = createStandaloneSceneGraph();
    const paint = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } as const;
    const fill = { referenceId: 'old', paint, opacity: 1, visible: true };
    const node = createTestNode('text');
    node.id = 'text';
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          { text: 'red', marks: [{ type: 'fills', attrs: { value: [fill] } }] },
        ],
      },
    ]);
    graph.addNode(node);
    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'text-field',
          field: 'fills',
          range: { from: 1, to: 4 },
        },
        value: [{ ...fill, referenceId: 'new' }],
      },
    );
    expect(result.ok && result.plan !== null).toBe(true);
  });

  it('plans one allowed property as the same effective value and node write', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', { appearance: { opacity: 1 } });
    node.id = 'rect';
    graph.addNode(node);

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: 0.4,
      },
    );

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null)
      throw new Error('expected an edit plan');
    expect(result.plan.effectiveNode.components.appearance.opacity).toBe(0.4);
    expect(result.plan.write).toMatchObject({
      kind: 'node-property',
      nodeId: node.id,
      value: { kind: 'value', value: 0.4 },
    });
  });

  it('materializes the canonical optional component when editing its property', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    node.id = 'child';
    delete node.components.layoutChild;
    graph.addNode(node);

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'component-field',
          component: 'layoutChild',
          path: ['participation'],
        },
        value: 'absolute',
      },
    );

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null) {
      throw new Error('expected an edit plan');
    }
    expect(result.plan.effectiveNode.components.layoutChild).toEqual({
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'absolute',
      bounds: { horizontal: {}, vertical: {} },
    });
  });

  it('materializes canonical constraint defaults before editing one axis', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    node.id = 'child';
    delete node.components.constraints;
    graph.addNode(node);

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'component-field',
          component: 'constraints',
          path: ['horizontal'],
        },
        value: 'max',
      },
    );

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null) {
      throw new Error('expected an edit plan');
    }
    expect(result.plan.effectiveNode.components.constraints).toEqual({
      horizontal: 'max',
      vertical: 'min',
    });
  });

  it('edits one counter-axis leaf while preserving the required current container', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    node.id = 'container';
    graph.addNode(node);

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'counterAxis', 'gap'],
        },
        value: 12,
      },
    );

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null) {
      throw new Error('expected an edit plan');
    }
    expect(
      result.plan.effectiveNode.components.children?.flexLayout?.counterAxis,
    ).toEqual({ mode: 'auto', gap: 12 });
    expect(result.plan.write).toMatchObject({
      kind: 'node-property',
      nodeId: node.id,
      value: { kind: 'value', value: 12 },
    });
  });

  it('produces no plan when an exact property already has the requested value', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', { appearance: { opacity: 1 } });
    node.id = 'rect';
    graph.addNode(node);

    const result = planEditIntents(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      [
        {
          kind: 'set-property',
          target: { kind: 'node', nodeId: node.id },
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: 1,
        },
      ],
    );

    expect(result).toEqual({ ok: true, plans: [] });
  });

  it('plans whole-document text fields and skips an unchanged document', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('text');
    node.id = 'label';
    node.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Label',
            marks: [{ type: 'fontSize', attrs: { value: 16 } }],
          },
        ],
      },
    ]);
    graph.addNode(node);
    const intent = (value: number) => ({
      kind: 'set-property' as const,
      target: { kind: 'node' as const, nodeId: node.id },
      property: { kind: 'text-field' as const, field: 'fontSize' as const },
      value,
    });

    expect(
      planEditIntents({ pageId: PAGE_ID, graph, components: emptyComponents }, [
        intent(16),
      ]),
    ).toEqual({ ok: true, plans: [] });

    const changed = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      intent(24),
    );
    expect(changed.decision).toEqual({ enabled: true });
    if (!changed.ok || changed.plan === null) {
      throw new Error('expected a text edit plan');
    }
    expect(changed.plan.write).toMatchObject({
      kind: 'node-property',
      nodeId: node.id,
      property: { kind: 'text-field', field: 'fontSize' },
    });
  });

  it('materializes paragraph and list fields without treating them as bindable marks', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('text');
    node.id = 'label';
    node.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Label', marks: [] }] },
    ]);
    graph.addNode(node);

    const align = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: { kind: 'text-field', field: 'textAlign' },
        value: 'center',
      },
    );
    if (!align.ok || align.plan === null) {
      throw new Error('expected a text alignment plan');
    }
    expect(
      textFragmentToPmJson(align.plan.effectiveNode.components.text!.doc),
    ).toMatchObject({
      content: [{ type: 'paragraph', attrs: { textAlign: 'center' } }],
    });

    const list = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: { kind: 'text-field', field: 'listStyle' },
        value: 'bullet',
      },
    );
    if (!list.ok || list.plan === null) {
      throw new Error('expected a list-style plan');
    }
    expect(
      textFragmentToPmJson(list.plan.effectiveNode.components.text!.doc),
    ).toMatchObject({ content: [{ type: 'bullet_list' }] });

    expect(
      propertyTargetToBindingTarget({
        kind: 'text-field',
        field: 'textAlign',
      }),
    ).toBeNull();
    expect(
      propertyTargetToBindingTarget({
        kind: 'text-field',
        field: 'listStyle',
      }),
    ).toBeNull();
  });

  it('rejects a restricted instance-layer property before producing a write', () => {
    const fixture = instanceLayerFixture();

    const result = planEditIntent(fixture.context, {
      kind: 'set-property',
      target: fixture.target,
      property: {
        kind: 'component-field',
        component: 'transform',
        path: ['width'],
      },
      value: 240,
    });

    expect(result).toEqual({
      ok: false,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    });
  });

  it('plans path structure for a node and rejects it for an instance layer', () => {
    const graph = createStandaloneSceneGraph();
    const path = createTestNode('path', {
      path: { subPaths: [], fillRule: 'nonzero' },
    });
    path.id = 'path';
    graph.addNode(path);
    const subPaths: SubPath[] = [
      {
        closed: false,
        vertices: [
          {
            x: 10,
            y: 20,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight',
          },
        ],
      },
    ];

    const nodeResult = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-structure',
        target: { kind: 'node', nodeId: path.id },
        property: {
          kind: 'component-field',
          component: 'path',
          path: ['subPaths'],
        },
        value: subPaths,
      },
    );

    expect(nodeResult.decision).toEqual({ enabled: true });
    if (!nodeResult.ok || nodeResult.plan === null) {
      throw new Error('expected a structure edit plan');
    }
    expect(nodeResult.plan.effectiveNode.components.path?.subPaths).toEqual(
      subPaths,
    );
    expect(nodeResult.plan.write).toEqual({
      kind: 'node-structure',
      nodeId: path.id,
    });

    const fixture = instanceLayerFixture('path');
    const instanceResult = planEditIntent(fixture.context, {
      kind: 'set-structure',
      target: fixture.target,
      property: {
        kind: 'component-field',
        component: 'path',
        path: ['subPaths'],
      },
      value: subPaths,
    });
    expect(instanceResult).toEqual({
      ok: false,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    });
  });

  it('plans an allowed instance-layer property as one normalized override', () => {
    const fixture = instanceLayerFixture();

    const result = planEditIntent(fixture.context, {
      kind: 'set-property',
      target: fixture.target,
      property: {
        kind: 'component-field',
        component: 'appearance',
        path: ['opacity'],
      },
      value: 0.25,
    });

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null)
      throw new Error('expected an edit plan');
    expect(result.plan.effectiveNode.components.appearance.opacity).toBe(0.25);
    expect(result.plan.write).toMatchObject({
      kind: 'instance-property-override',
      instanceId: fixture.instanceId,
      override: {
        layerPath: fixture.target.layerPath,
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: { kind: 'value', value: 0.25 },
      },
      properties: [
        {
          layerPath: fixture.target.layerPath,
          value: { kind: 'value', value: 0.25 },
        },
      ],
    });
  });

  it('stores an instance-root property at the canonical empty layer path', () => {
    const fixture = instanceLayerFixture();

    const result = planEditIntent(fixture.context, {
      kind: 'set-property',
      target: { kind: 'node', nodeId: fixture.instanceId },
      property: {
        kind: 'component-field',
        component: 'appearance',
        path: ['opacity'],
      },
      value: 0.4,
    });

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null) {
      throw new Error('expected an edit plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'instance-property-override',
      instanceId: fixture.instanceId,
      override: {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: { kind: 'value', value: 0.4 },
      },
    });
  });

  it('allows only leaf padding and spacing changes on an instance root', () => {
    const fixture = instanceLayerFixture();
    const graph = fixture.context.graph;
    graph.updateComponent('variant', 'children', {
      clipContent: false,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 8 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 8, right: 8, bottom: 8, left: 8 },
        strokesIncludedInLayout: true,
      },
    });
    const allowed = planEditIntents(fixture.context, [
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: fixture.instanceId },
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'distribution', 'gap'],
        },
        value: 24,
      },
    ]);

    expect(allowed.ok, JSON.stringify(allowed)).toBe(true);
    if (!allowed.ok) throw new Error('expected scalar override plans');
    expect(allowed.plans).toHaveLength(1);
    expect(
      allowed.plans.every(
        ({ write }) => write.kind === 'instance-property-override',
      ),
    ).toBe(true);

    const forbidden = planEditIntents(fixture.context, [
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: fixture.instanceId },
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'direction'],
        },
        value: 'vertical',
      },
    ]);
    expect(forbidden).toMatchObject({
      ok: false,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    });
    expect('plans' in forbidden).toBe(false);
  });

  it('keeps instance-root placement as a direct node write', () => {
    const fixture = instanceLayerFixture();

    const result = planEditIntent(fixture.context, {
      kind: 'set-property',
      target: { kind: 'node', nodeId: fixture.instanceId },
      property: {
        kind: 'component-field',
        component: 'transform',
        path: ['x'],
      },
      value: 48,
    });

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null) {
      throw new Error('expected an edit plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'node-property',
      nodeId: fixture.instanceId,
      value: { kind: 'value', value: 48 },
    });
  });

  it('stores instance-root size binding ownership in the same empty-path override', () => {
    const fixture = instanceLayerFixture();

    const result = planEditIntent(fixture.context, {
      kind: 'set-binding-source',
      target: { kind: 'node', nodeId: fixture.instanceId },
      binding: { kind: 'transform', field: 'width' },
      source: { source: '{dimensions.card}' },
    });

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null) {
      throw new Error('expected an edit plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'instance-property-override',
      instanceId: fixture.instanceId,
      override: {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        value: {
          kind: 'value',
          valueSource: { source: '{dimensions.card}' },
        },
      },
    });
  });

  it('materializes typed component values for the first descendant override', () => {
    const fixture = instanceLayerFixture('frame');

    const result = planEditIntent(fixture.context, {
      kind: 'set-property',
      target: fixture.target,
      property: {
        kind: 'component-field',
        component: 'componentProperties',
        path: ['values', 'show-detail'],
      },
      value: false,
    });

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok || result.plan === null) {
      throw new Error('expected an edit plan');
    }
    expect(result.plan.effectiveNode.components.componentProperties).toEqual({
      values: { 'show-detail': false },
    });
    expect(result.plan.write).toMatchObject({
      kind: 'instance-property-override',
      instanceId: fixture.instanceId,
      override: {
        layerPath: fixture.target.layerPath,
        property: {
          kind: 'component-field',
          component: 'componentProperties',
          path: ['values', 'show-detail'],
        },
        value: { kind: 'value', value: false },
      },
    });
  });

  it('plans a stable collection item update as one whole-collection value', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', {
      fills: {
        fills: [
          {
            referenceId: 'fill-1',
            paint: {
              type: 'solid',
              color: { r: 1, g: 0, b: 0, a: 1 },
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    node.id = 'rect';
    graph.addNode(node);

    const result = planEditIntents(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      [
        {
          kind: 'update-collection-item',
          target: { kind: 'node', nodeId: node.id },
          collection: 'fills',
          itemId: 'fill-1',
          itemIndex: 0,
          changes: { opacity: 0.25 },
        },
      ],
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected an edit plan');
    expect(result.plans).toHaveLength(1);
    expect(result.plans[0]?.property).toEqual({
      kind: 'component-field',
      component: 'fills',
      path: ['fills'],
    });
    expect(
      result.plans[0]?.effectiveNode.components.fills?.fills[0]?.opacity,
    ).toBe(0.25);
  });

  it('compares only the changed item and preserves id-only no-ops', () => {
    const graph = createStandaloneSceneGraph();
    const fills = Array.from({ length: 8 }, (_, index) => ({
      referenceId: 'item-' + index,
      paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    }));
    const node = createTestNode('rect', { fills: { fills } });
    graph.addNode(node);
    const context = { pageId: PAGE_ID, graph, components: emptyComponents };
    const target = { kind: 'node' as const, nodeId: node.id };
    const change = {
      kind: 'update-collection-item',
      collection: 'fills',
      target,
      itemId: 'item-7',
      itemIndex: 7,
      changes: { opacity: 0.25 },
    } as const;
    const stringify = vi.spyOn(shared, 'canonicalJsonStringify');
    try {
      const result = planEditIntent(context, change);
      expect(result).toMatchObject({
        ok: true,
        plan: { write: { kind: 'node-property' } },
      });
      expect(stringify).toHaveBeenCalledTimes(2);
      expect(stringify.mock.calls.map(([item]) => item)).toEqual([
        expect.objectContaining({ opacity: 1 }),
        expect.objectContaining({ opacity: 0.25 }),
      ]);
    } finally {
      stringify.mockRestore();
    }

    expect(
      planEditIntent(context, { ...change, changes: { opacity: 1 } }),
    ).toMatchObject({ ok: true, plan: null });
    expect(
      planEditIntent(context, {
        kind: 'replace-collection',
        collection: 'fills',
        target,
        items: fills.map((item, i) => ({ ...item, referenceId: 'new-' + i })),
      }),
    ).toMatchObject({ ok: true, plan: null });
  });

  it('materializes the active variant collection from its resolved source page on first instance edit', () => {
    const graph = createStandaloneSceneGraph();
    const sourceGraph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      fills: {
        fills: [
          {
            paint: {
              type: 'solid',
              color: { r: 1, g: 0, b: 0, a: 1 },
            },
            opacity: 1,
            visible: true,
          },
          {
            paint: {
              type: 'solid',
              color: { r: 0, g: 0, b: 1, a: 1 },
            },
            opacity: 0.5,
            visible: true,
          },
        ],
      },
    });
    variant.id = 'variant';
    sourceGraph.addNode(set);
    sourceGraph.addNode(variant, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    delete instance.components.fills;
    graph.addNode(instance);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === PAGE_ID && nodeId === set.id
          ? {
              address: { pageId: 'components', nodeId },
              node: set,
              scene: sourceGraph,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'components' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'components' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components },
      {
        kind: 'update-collection-item',
        target: { kind: 'node', nodeId: instance.id },
        collection: 'fills',
        itemId: 'first-fill',
        itemIndex: 0,
        changes: { opacity: 0.25 },
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok || result.plan === null) {
      throw new Error('expected an inherited collection edit plan');
    }
    expect(result.plan.effectiveNode.components.fills?.fills).toEqual([
      expect.objectContaining({
        referenceId: 'first-fill',
        opacity: 0.25,
      }),
      expect.objectContaining({ opacity: 0.5 }),
    ]);
  });

  it('keeps inherited item no-ops unowned, rejects missing items, and captures equal-valued binding edits', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
        valueSources: {
          sources: { 'effect:shadow:color': { source: '#ff000033' } },
        },
        effects: {
          effects: [
            {
              referenceId: 'shadow',
              type: 'dropShadow',
              visible: true,
              color: { r: 1, g: 0, b: 0, a: 0.2 },
              offset: { x: 0, y: 4 },
              radius: 8,
              spread: 0,
            },
          ],
        },
      }),
      id: 'variant',
    };
    const instance = {
      ...createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
      id: 'instance',
    };
    delete instance.components.effects;
    graph.addNode(set);
    graph.addNode(variant, 'set');
    graph.addNode(instance);
    const components: ComponentIndexReader = {
      ...emptyComponents,
      resolveComponentSet: () => ({
        address: { pageId: PAGE_ID, nodeId: 'set' },
        node: set,
        scene: graph,
      }),
      getVariant: () => variant,
    };
    const context = { pageId: PAGE_ID, graph, components };
    const intent = {
      kind: 'set-property',
      target: { kind: 'node', nodeId: 'instance' },
      property: {
        kind: 'collection-item-field',
        component: 'effects',
        itemId: 'shadow',
        field: 'color',
      },
      value: { r: 1, g: 0, b: 0, a: 0.2 },
    } as const;
    expect(planEditIntent(context, intent)).toMatchObject({
      ok: true,
      plan: null,
    });
    expect(
      planEditIntent(context, {
        ...intent,
        property: { ...intent.property, itemId: 'missing' },
      }).ok,
    ).toBe(false);
    expect(
      planEditIntents(context, [
        intent,
        {
          kind: 'set-binding-source',
          target: intent.target,
          binding: { kind: 'effect', effectKey: 'shadow', field: 'color' },
          source: { source: '#ff000033' },
        },
      ]),
    ).toMatchObject({ ok: true, plans: [] });
    const cleared = planEditIntents(context, [
      intent,
      {
        kind: 'clear-binding',
        target: intent.target,
        binding: { kind: 'effect', effectKey: 'shadow', field: 'color' },
      },
    ]);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) throw new Error('expected inherited binding clear');
    expect(cleared.plans.length).toBeGreaterThan(0);
    expect(
      cleared.plans.at(-1)!.effectiveNode.components.valueSources?.sources[
        'effect:shadow:color'
      ],
    ).toBeUndefined();
    const bound = planEditIntents(context, [
      intent,
      {
        kind: 'set-binding-source',
        target: intent.target,
        binding: { kind: 'effect', effectKey: 'shadow', field: 'color' },
        source: {
          source: '#ff0000',
          modifier: { type: 'alpha', value: '{soft}', space: 'srgb' },
        },
      },
    ]);
    expect(bound.ok).toBe(true);
    if (!bound.ok) throw new Error('expected inherited binding edit');
    expect(bound.plans).toHaveLength(2);
    expect(
      bound.plans.at(-1)!.effectiveNode.components.valueSources!.sources[
        'effect:shadow:color'
      ],
    ).toMatchObject({
      source: '#ff0000',
      modifier: { value: '{soft}' },
    });
    expect(graph.getNode('instance')!.components.effects).toBeUndefined();
  });

  it('produces no plan when a collection update changes no semantic value', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', {
      fills: {
        fills: [
          {
            paint: {
              type: 'solid',
              color: { r: 1, g: 0, b: 0, a: 1 },
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    node.id = 'rect';
    graph.addNode(node);

    const result = planEditIntents(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      [
        {
          kind: 'update-collection-item',
          target: { kind: 'node', nodeId: node.id },
          collection: 'fills',
          itemId: 'new-fill-id',
          itemIndex: 0,
          changes: { opacity: 1 },
        },
      ],
    );

    expect(result).toEqual({ ok: true, plans: [] });
  });

  it('keys property values and binding ownership independently', () => {
    const target = { kind: 'node', nodeId: 'rect' } as const;
    const propertyIntent = {
      kind: 'set-property',
      target,
      property: {
        kind: 'component-field',
        component: 'transform',
        path: ['width'],
      },
      value: 100,
    } as const;
    const bindingIntent = {
      kind: 'clear-binding',
      target,
      binding: { kind: 'transform', field: 'width' },
    } as const;

    expect(editIntentKey(propertyIntent)).not.toBe(
      editIntentKey(bindingIntent),
    );
    expect(editIntentKey({ ...propertyIntent, value: 200 })).toBe(
      editIntentKey(propertyIntent),
    );
  });

  it('keeps a property write and its explicit binding removal as two planned writes', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', {
      valueSources: {
        sources: { 'transform:width': { source: '1rem' } },
      },
    });
    node.id = 'bound-rect';
    graph.addNode(node);
    const target = { kind: 'node', nodeId: node.id } as const;

    const result = planEditIntents(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      [
        {
          kind: 'set-property',
          target,
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          value: 120,
        },
        {
          kind: 'clear-binding',
          target,
          binding: { kind: 'transform', field: 'width' },
        },
      ],
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected an edit plan');
    expect(result.plans.map(({ write }) => write.kind)).toEqual([
      'node-property',
      'node-binding',
    ]);
    expect(
      result.plans.at(-1)?.effectiveNode.components.valueSources?.sources,
    ).toEqual({});
  });

  it('strips removed source metadata before direct or override persistence', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    node.id = 'bound-rect';
    graph.addNode(node);
    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-binding-source',
        target: { kind: 'node', nodeId: node.id },
        binding: { kind: 'transform', field: 'width' },
        source: {
          source: '{dimensions.card}',
          targetKey: 'layout:gap',
        } as never,
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok || result.plan === null) {
      throw new Error('expected a binding plan');
    }
    expect(result.plan.write).toMatchObject({
      kind: 'node-binding',
      sources: {
        'transform:width': { source: '{dimensions.card}' },
      },
    });
    expect(
      result.plan.effectiveNode.components.valueSources?.sources[
        'transform:width'
      ],
    ).not.toHaveProperty('targetKey');
  });
});

function instanceLayerFixture(
  childType: 'rect' | 'path' | 'frame' | 'text' = 'rect',
) {
  const graph = createStandaloneSceneGraph();
  const layerId = componentLayerId('label');
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  graph.addNode(set);
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  graph.addNode(variant, set.id);
  const child =
    childType === 'path'
      ? createTestNode('path', {
          componentLayer: { id: layerId },
          path: { subPaths: [], fillRule: 'nonzero' },
        })
      : childType === 'frame'
        ? createTestNode('frame', {
            componentLayer: { id: layerId },
            instance: {
              componentSetId: 'nested-set',
              variantId: 'nested-variant',
            },
            instanceOverrides: { properties: [] },
          })
        : childType === 'text'
          ? createTestNode('text', { componentLayer: { id: layerId } })
          : createTestNode('rect', {
              componentLayer: { id: layerId },
              appearance: { opacity: 1 },
            });
  child.id = 'child';
  graph.addNode(child, variant.id);
  const instance = createTestNode('frame', {
    instance: { componentSetId: set.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance';
  graph.addNode(instance);
  const components: ComponentIndexReader = {
    resolveComponentSet: ({ pageId, nodeId }) =>
      pageId === PAGE_ID && nodeId === set.id
        ? { address: { pageId, nodeId }, node: set, scene: graph }
        : undefined,
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === PAGE_ID && nodeId === set.id ? set : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === PAGE_ID &&
      componentSetId === set.id &&
      variantId === variant.id
        ? graph.getNode(variant.id)
        : undefined,
    getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
      pageId === PAGE_ID &&
      componentSetId === set.id &&
      variantId === variant.id &&
      layerPath.length === 1 &&
      layerPath[0] === layerId
        ? graph.getNode(child.id)
        : undefined,
    getInstances: () => [],
  };
  return {
    instanceId: instance.id,
    target: {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    } as const,
    context: { pageId: PAGE_ID, graph, components },
  };
}

it('detaches an instance text binding recaptured after its persisted range acquired a stable identity', () => {
  const fixture = instanceLayerFixture('text');
  const graph = fixture.context.graph;
  graph.editTextBody('child', (body) =>
    body.materializeTextOverride('redblue'),
  );
  const child = graph.getNode('child')!;
  const fillKey = child.components.fills!.fills[0]!.referenceId!;
  const captured = captureTextRange(child.components.text!.doc, {
    from: 1,
    to: 4,
  });
  graph.updateComponent(fixture.instanceId, 'instanceOverrides', {
    properties: [
      {
        layerPath: fixture.target.layerPath,
        property: {
          kind: 'collection-item-field',
          component: 'fills',
          itemId: fillKey,
          field: 'paint',
          range: { ...captured, id: 'persisted-range' },
        },
        value: {
          kind: 'value',
          value: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
          valueSource: { source: '{brand.green}' },
        },
      },
    ],
  });
  const result = planEditIntent(fixture.context, {
    kind: 'clear-binding',
    target: fixture.target,
    binding: { kind: 'fill', fillKey, field: 'paint', range: captured },
  });
  if (!result.ok || result.plan === null)
    throw new Error('Expected scoped instance binding detach');
  expect(
    Object.values(
      result.plan.effectiveNode.components.valueSources?.sources ?? {},
    ),
  ).toEqual([]);
  if (result.plan.write.kind !== 'instance-property-override')
    throw new Error('Expected instance override');
  expect(result.plan.write.properties).toHaveLength(1);
  expect(result.plan.write.properties[0]!.value).not.toHaveProperty(
    'valueSource',
  );
});
