import { uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import {
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import type { BaseNode } from '@repo/engine/nodes';
import { planCompositeBindings } from '@/features/editor/core/operations/values/composite';

/**
 * The composite plan helpers are pure: they take a `BaseNode` and return a
 * list of `{ target, subField }` legs. We exercise them on standalone
 * graphs (no doc, no Yjs) to confirm shape, ordering, and the empty-plan
 * cases that gate `canApplyVariable`.
 */

function freshGraph() {
  return createStandaloneSceneGraph();
}

function addRect(
  graph: ReturnType<typeof freshGraph>,
  overrides?: Parameters<typeof createTestNode>[1],
): BaseNode {
  const node = createTestNode('rect', overrides);
  graph.addNode(node);
  return graph.getNode(node.id)!;
}

function addText(graph: ReturnType<typeof freshGraph>): BaseNode {
  const node = createTestNode('text');
  graph.addNode(node);
  return graph.getNode(node.id)!;
}

describe('planCompositeBindings — typography', () => {
  it('returns every bindable typography text-field leg for a text node', () => {
    const node = addText(freshGraph());
    const plan = planCompositeBindings(node, 'typography');

    expect(plan).toHaveLength(9);
    const fields = plan.map((leg) => leg.subField).sort();
    expect(fields).toEqual(
      [
        'fontFamily',
        'fontSize',
        'fontWeight',
        'letterSpacing',
        'lineHeight',
        'paragraphIndent',
        'paragraphSpacing',
        'textCase',
        'textDecoration',
      ].sort(),
    );
    // Every leg targets the text component.
    expect(plan.every((leg) => leg.target.kind === 'text')).toBe(true);
    // subField === target.field for typography (1:1 mapping).
    for (const leg of plan) {
      if (leg.target.kind === 'text')
        expect(leg.target.field).toBe(leg.subField);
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
            weight: uniformValue(1),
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
            weight: uniformValue(1),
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
    if (
      plan[0]?.target.kind === 'stroke' &&
      plan[1]?.target.kind === 'stroke'
    ) {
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
            type: 'dropShadow',
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 4 },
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
      plan.flatMap((leg) =>
        leg.target.kind === 'effect' ? [leg.target.effectKey] : [],
      ),
    );
    expect(keys.size).toBe(1);
    expect(keys.has('effect-A')).toBe(true);
  });

  it('returns an empty plan when the node has no effect', () => {
    expect(planCompositeBindings(addRect(freshGraph()), 'boxShadow')).toEqual(
      [],
    );
  });
});

describe('planCompositeBindings — non-fanout types', () => {
  it.each(['color', 'opacity', 'sizing'] as const)(
    'returns an empty plan for atomic type %s',
    (type) => {
      expect(planCompositeBindings(addRect(freshGraph()), type)).toEqual([]);
    },
  );
});
