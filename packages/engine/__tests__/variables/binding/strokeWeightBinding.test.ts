import { describe, it, expect } from 'vitest';
import type { Stroke, RGBA } from '@repo/paint';
import { uniformStrokeWeight, perSideStrokeWeight } from '@repo/paint';
import { writeResolvedValue } from '../../../src/variables/binding/writeBack';
import type { SceneGraph } from '../../../src/scene';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createNode } from '../../../src/nodes/factory';
import type { ParsedLiteral } from '../../../src/variables/source/literalParsers';

const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };
const dim = (value: number): ParsedLiteral => ({ type: 'dimension', value, unit: null });

function addRectWithStroke(graph: SceneGraph, stroke: Stroke): string {
  const node = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 50 } });
  node.components.strokes = { strokes: [stroke] };
  graph.addNode(node);
  return node.id;
}

describe('stroke width binding writes a UNIFORM weight', () => {
  it('resolving a stroke/width target lands a uniform weight (byte-identical to before)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRectWithStroke(graph, {
      paint: { type: 'solid', color: BLACK },
      weight: uniformStrokeWeight(1),
      opacity: 1,
      position: 'center',
      visible: true,
      referenceId: 's1',
    });

    writeResolvedValue(graph, id, { kind: 'stroke', strokeKey: 's1', field: 'width' }, dim(5));

    expect(graph.getNode(id)?.components.strokes?.strokes[0]?.weight).toEqual(uniformStrokeWeight(5));
  });
});

describe('borderSide binding targets a STABLE edge field', () => {
  it('writes one edge (aspect: width), expanding a uniform weight and preserving the other sides', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRectWithStroke(graph, {
      paint: { type: 'solid', color: BLACK },
      weight: uniformStrokeWeight(2),
      opacity: 1,
      position: 'center',
      visible: true,
    });

    writeResolvedValue(graph, id, { kind: 'borderSide', side: 'right', aspect: 'width' }, dim(9));

    expect(graph.getNode(id)?.components.strokes?.strokes[0]?.weight).toEqual(
      perSideStrokeWeight({ top: 2, right: 9, bottom: 2, left: 2 }),
    );
  });

  it('updates one edge of an already per-side weight, leaving the others untouched', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRectWithStroke(graph, {
      paint: { type: 'solid', color: BLACK },
      weight: perSideStrokeWeight({ top: 1, right: 2, bottom: 3, left: 4 }),
      opacity: 1,
      position: 'inside',
      visible: true,
    });

    writeResolvedValue(graph, id, { kind: 'borderSide', side: 'top', aspect: 'width' }, dim(7));

    expect(graph.getNode(id)?.components.strokes?.strokes[0]?.weight).toEqual(
      perSideStrokeWeight({ top: 7, right: 2, bottom: 3, left: 4 }),
    );
  });

  it('borderSide with aspect: color stays a no-op (per-side colour is out of the width model)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRectWithStroke(graph, {
      paint: { type: 'solid', color: BLACK },
      weight: uniformStrokeWeight(2),
      opacity: 1,
      position: 'center',
      visible: true,
    });

    writeResolvedValue(graph, id, { kind: 'borderSide', side: 'left', aspect: 'color' }, {
      type: 'color',
      rgba: { r: 1, g: 0, b: 0, a: 1 },
    });

    // Untouched — weight unchanged.
    expect(graph.getNode(id)?.components.strokes?.strokes[0]?.weight).toEqual(uniformStrokeWeight(2));
  });

  it('two edge writes in ONE batch COMPOSE — the second does not clobber the first', () => {
    // Both edge writes land inside a single `batchUpdate`, so the observer /
    // shadow rebuild fires only at transaction end. The second call must read
    // the CURRENT weight (with `top` already set) from the live CRDT — not the
    // pre-batch shadow — or it re-expands the original uniform weight and
    // clobbers `top` back to 1.
    const graph = createStandaloneSceneGraph();
    const id = addRectWithStroke(graph, {
      paint: { type: 'solid', color: BLACK },
      weight: uniformStrokeWeight(1),
      opacity: 1,
      position: 'center',
      visible: true,
    });

    graph.batchUpdate(() => {
      writeResolvedValue(graph, id, { kind: 'borderSide', side: 'top', aspect: 'width' }, dim(10));
      writeResolvedValue(graph, id, { kind: 'borderSide', side: 'right', aspect: 'width' }, dim(20));
    });

    expect(graph.getNode(id)?.components.strokes?.strokes[0]?.weight).toEqual(
      perSideStrokeWeight({ top: 10, right: 20, bottom: 1, left: 1 }),
    );
  });
});
