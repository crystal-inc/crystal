import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { BaseNode } from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import { planCompositeBindings } from '@/features/editor/core/operations/variables/composite';

/**
 * The composite plan helpers are pure: they take a `BaseNode` and return a
 * list of `{ target, subField }` legs. We exercise them on standalone
 * graphs (no doc, no Yjs) to confirm shape, ordering, and the empty-plan
 * cases that gate `canApplyVariable`.
 */

function freshGraph() {
  return createStandaloneSceneGraph();
}

function addRect(graph: ReturnType<typeof freshGraph>, overrides?: Parameters<typeof createNode>[2]): BaseNode {
  const node = createNode('rect', undefined, overrides);
  graph.addNode(node);
  return graph.getNode(node.id)!;
}

function addText(graph: ReturnType<typeof freshGraph>): BaseNode {
  const node = createNode('text');
  graph.addNode(node);
  return graph.getNode(node.id)!;
}

describe('planCompositeBindings — typography', () => {
  it('returns 8 text-field legs for a text node', () => {
    const node = addText(freshGraph());
    const plan = planCompositeBindings(node, 'typography');

    expect(plan).toHaveLength(8);
    const fields = plan.map((leg) => leg.subField).sort();
    expect(fields).toEqual(
      [
        'fontFamily',
        'fontSize',
        'fontWeight',
        'letterSpacing',
        'lineHeight',
        'paragraphSpacing',
        'textCase',
        'textDecoration',
      ].sort(),
    );
    // Every leg targets the text component.
    expect(plan.every((leg) => leg.target.kind === 'text')).toBe(true);
    // subField === target.field for typography (1:1 mapping).
    for (const leg of plan) {
      if (leg.target.kind === 'text') expect(leg.target.field).toBe(leg.subField);
    }
  });

  it('returns an empty plan for non-text nodes', () => {
    const node = addRect(freshGraph());
    expect(planCompositeBindings(node, 'typography')).toEqual([]);
  });
});

describe('planCompositeBindings — border', () => {
  it('returns color + width legs targeting the first stroke', () => {
    const node = addRect(freshGraph(), {
      strokes: {
        strokes: [
          {
            referenceId: 'stroke-A',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            width: 1,
            opacity: 1,
            position: 'center',
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });

    const plan = planCompositeBindings(node, 'border');

    expect(plan).toEqual([
      {
        target: { kind: 'stroke', strokeKey: 'stroke-A', field: 'paint' },
        subField: 'color',
      },
      {
        target: { kind: 'stroke', strokeKey: 'stroke-A', field: 'width' },
        subField: 'width',
      },
    ]);
  });

  it('returns an empty plan when the node has no stroke', () => {
    expect(planCompositeBindings(addRect(freshGraph()), 'border')).toEqual([]);
  });

  it('generates a stroke key when the first stroke lacks a referenceId', () => {
    const node = addRect(freshGraph(), {
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            width: 1,
            opacity: 1,
            position: 'center',
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    const plan = planCompositeBindings(node, 'border');
    expect(plan).toHaveLength(2);
    if (plan[0]?.target.kind === 'stroke' && plan[1]?.target.kind === 'stroke') {
      // The same generated key is reused across both legs (it points at the
      // same stroke).
      expect(plan[0].target.strokeKey).toBe(plan[1].target.strokeKey);
      expect(plan[0].target.strokeKey).toBeTruthy();
    }
  });
});

describe('planCompositeBindings — boxShadow', () => {
  it('returns 5 effect legs targeting the first effect', () => {
    const node = addRect(freshGraph(), {
      effects: {
        effects: [
          {
            referenceId: 'effect-A',
            type: 'drop-shadow',
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 4 },
            blur: 8,
            radius: 8,
            spread: 0,
            visible: true,
          },
        ],
      },
    });

    const plan = planCompositeBindings(node, 'boxShadow');

    expect(plan).toHaveLength(5);
    const fields = plan.map((leg) => leg.subField).sort();
    expect(fields).toEqual(['blur', 'color', 'spread', 'x', 'y']);
    const keys = new Set(
      plan.flatMap((leg) => (leg.target.kind === 'effect' ? [leg.target.effectKey] : [])),
    );
    expect(keys.size).toBe(1);
    expect(keys.has('effect-A')).toBe(true);
  });

  it('returns an empty plan when the node has no effect', () => {
    expect(planCompositeBindings(addRect(freshGraph()), 'boxShadow')).toEqual([]);
  });
});

describe('planCompositeBindings — composition (value-aware)', () => {
  it('maps known keys (fill, opacity, borderRadius) to their atomic targets', () => {
    const node = addRect(freshGraph(), {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
      cornerRadius: { cornerRadius: 4 },
    });

    const plan = planCompositeBindings(node, 'composition', {
      fill: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } },
      opacity: { kind: 'raw', value: 0.5 },
      borderRadius: { kind: 'raw', value: 8 },
    });

    expect(plan).toHaveLength(3);
    const subFields = plan.map((leg) => leg.subField).sort();
    expect(subFields).toEqual(['borderRadius', 'fill', 'opacity']);

    const fillLeg = plan.find((l) => l.subField === 'fill');
    expect(fillLeg?.target).toEqual({ kind: 'fill', fillKey: 'fill-A', field: 'paint' });

    const opacityLeg = plan.find((l) => l.subField === 'opacity');
    expect(opacityLeg?.target).toEqual({ kind: 'appearance', field: 'opacity' });

    const radiusLeg = plan.find((l) => l.subField === 'borderRadius');
    expect(radiusLeg?.target).toEqual({ kind: 'cornerRadius', field: 'all' });
  });

  it('skips unknown keys (best-effort, mirrors Tokens Studio)', () => {
    const node = addRect(freshGraph());
    const plan = planCompositeBindings(node, 'composition', {
      mysteryProp: { kind: 'raw', value: 42 },
      anotherCustom: { kind: 'raw', value: 'foo' },
    });
    expect(plan).toEqual([]);
  });

  it('skips known keys whose target slot is missing on the node', () => {
    // Rect with no stroke → borderColor / borderWidth keys silently drop.
    const node = addRect(freshGraph());
    const plan = planCompositeBindings(node, 'composition', {
      borderColor: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } },
      borderWidth: { kind: 'raw', value: 2 },
      opacity: { kind: 'raw', value: 0.5 }, // this one survives
    });
    expect(plan).toHaveLength(1);
    expect(plan[0]?.subField).toBe('opacity');
  });

  it('disambiguates fill vs borderColor by key name (both are color)', () => {
    const node = addRect(freshGraph(), {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
      strokes: {
        strokes: [
          {
            referenceId: 'stroke-A',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            width: 1,
            opacity: 1,
            position: 'center',
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });

    const plan = planCompositeBindings(node, 'composition', {
      fill: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } },
      borderColor: { kind: 'raw', value: { r: 0, g: 1, b: 0, a: 1 } },
    });

    const fillLeg = plan.find((l) => l.subField === 'fill');
    const borderLeg = plan.find((l) => l.subField === 'borderColor');
    expect(fillLeg?.target).toEqual({ kind: 'fill', fillKey: 'fill-A', field: 'paint' });
    expect(borderLeg?.target).toEqual({ kind: 'stroke', strokeKey: 'stroke-A', field: 'paint' });
  });

  it('returns an empty plan when value is undefined or null', () => {
    expect(planCompositeBindings(addRect(freshGraph()), 'composition', undefined)).toEqual([]);
    expect(planCompositeBindings(addRect(freshGraph()), 'composition', null)).toEqual([]);
  });
});

describe('planCompositeBindings — non-fanout types', () => {
  it.each(['transition', 'gradient', 'color', 'opacity'] as const)(
    'returns an empty plan for %s',
    (type) => {
      expect(planCompositeBindings(addRect(freshGraph()), type)).toEqual([]);
    },
  );
});
