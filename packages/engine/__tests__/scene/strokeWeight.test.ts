import { uniformValue, perSideValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import type { Stroke } from '@repo/paint';
import { strokeScalarWidth } from '@repo/paint';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { cloneNode } from '../../src/nodes/clone';
import { decodeStrokeWeight } from '../../src/scene/strokeWeightSchema';
import { SceneSchemaError } from '../../src/scene/errors';
import { supportsPerSideStroke } from '../../src/scene/styleTargetPolicy';
import { getNodeStrokeOutset } from '../../src/geometry/bounds';
import type { NodeType } from '../../src/nodes/types';

const BLACK = { r: 0, g: 0, b: 0, a: 1 };

function rectWithStroke(stroke: Stroke) {
  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
  });
  node.components.strokes = { strokes: [stroke] };
  return node;
}

describe('StrokeWeight CRDT round-trip through SceneGraph', () => {
  it('round-trips a UNIFORM stroke weight', () => {
    const graph = createStandaloneSceneGraph();
    const node = rectWithStroke({
      paint: { type: 'solid', color: BLACK },
      weight: uniformValue(3),
      opacity: 1,
      position: 'center',
      visible: true,
    });
    graph.addNode(node);
    expect(
      graph.getNode(node.id)?.components.strokes?.strokes[0]?.weight,
    ).toEqual(uniformValue(3));
  });

  it('round-trips a PER-SIDE stroke weight (edge order preserved)', () => {
    const graph = createStandaloneSceneGraph();
    const weight = perSideValue({ top: 1, right: 2, bottom: 3, left: 4 });
    const node = rectWithStroke({
      paint: { type: 'solid', color: BLACK },
      weight,
      opacity: 1,
      position: 'inside',
      visible: true,
    });
    graph.addNode(node);
    expect(
      graph.getNode(node.id)?.components.strokes?.strokes[0]?.weight,
    ).toEqual(weight);
  });
});

describe('decodeStrokeWeight (fail-closed persisted decode)', () => {
  it('accepts a valid uniform weight', () => {
    expect(decodeStrokeWeight({ kind: 'uniform', value: 2 })).toEqual(
      uniformValue(2),
    );
  });

  it('accepts a valid per-side weight', () => {
    expect(
      decodeStrokeWeight({
        kind: 'per-side',
        values: { top: 1, right: 2, bottom: 3, left: 4 },
      }),
    ).toEqual(perSideValue({ top: 1, right: 2, bottom: 3, left: 4 }));
  });

  it('throws a typed SceneSchemaError on a corrupt weight (bare number, never NaN, never clamp)', () => {
    expect(() => decodeStrokeWeight(2)).toThrow(SceneSchemaError);
  });

  it('throws on a NaN / negative / missing-edge weight', () => {
    expect(() => decodeStrokeWeight({ kind: 'uniform', value: NaN })).toThrow(
      SceneSchemaError,
    );
    expect(() => decodeStrokeWeight({ kind: 'uniform', value: -1 })).toThrow(
      SceneSchemaError,
    );
    expect(() =>
      decodeStrokeWeight({
        kind: 'per-side',
        values: { top: 1, right: 2, bottom: 3 },
      }),
    ).toThrow(SceneSchemaError);
  });

  it('the thrown error is tagged to the strokes component', () => {
    try {
      decodeStrokeWeight('nonsense');
      throw new Error('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(SceneSchemaError);
      expect((err as SceneSchemaError).issue).toMatchObject({
        component: 'strokes',
      });
    }
  });
});

describe('cloneNode preserves stroke weight independently', () => {
  it('deep-copies a per-side weight so a clone edit cannot leak into the source', () => {
    const weight = perSideValue({ top: 1, right: 2, bottom: 3, left: 4 });
    const node = rectWithStroke({
      paint: { type: 'solid', color: BLACK },
      weight,
      opacity: 1,
      position: 'inside',
      visible: true,
    });
    const clone = cloneNode(node, 'variant');
    expect(clone.components.strokes?.strokes[0]?.weight).toEqual(weight);
    const cloneWeight = clone.components.strokes!.strokes[0]!.weight;
    const sourceWeight = node.components.strokes!.strokes[0]!.weight;
    if (cloneWeight.kind === 'per-side' && sourceWeight.kind === 'per-side') {
      expect(cloneWeight.values).not.toBe(sourceWeight.values);
    }
  });
});

describe('stroke outset reads through the scalar reducer', () => {
  it('an outside per-side stroke outsets by its MAX side', () => {
    const graph = createStandaloneSceneGraph();
    const node = rectWithStroke({
      paint: { type: 'solid', color: BLACK },
      weight: perSideValue({ top: 1, right: 8, bottom: 1, left: 1 }),
      opacity: 1,
      position: 'outside',
      visible: true,
    });
    graph.addNode(node);
    // outside → outset === scalar width === max side (8)
    expect(getNodeStrokeOutset(graph.getNode(node.id)!)).toBe(
      strokeScalarWidth(perSideValue({ top: 1, right: 8, bottom: 1, left: 1 })),
    );
    expect(getNodeStrokeOutset(graph.getNode(node.id)!)).toBe(8);
  });
});

describe('supportsPerSideStroke — rectangular box eligibility', () => {
  it('is true for rectangles and frames (including component/instance frames)', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(supportsPerSideStroke(rect)).toBe(true);
    expect(supportsPerSideStroke(frame)).toBe(true);
  });

  it('is false for every other stroke-bearing node type', () => {
    const nonRect: NodeType[] = [
      'ellipse',
      'text',
      'line',
      'arrow',
      'image',
      'path',
      'section',
      'polygon',
      'star',
    ];
    for (const type of nonRect) {
      expect(
        supportsPerSideStroke(
          createNode(type, {
            transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          }),
        ),
      ).toBe(false);
    }
  });
});
