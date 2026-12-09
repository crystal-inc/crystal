import { perCornerValue, uniformValue } from '@repo/shared';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';

import { CORNER_RADIUS, SYS_ID, SYS_TYPE } from '../../src/scene/keys';
import { rebuildShadow } from '../../src/scene/shadow';
import { SceneSchemaError } from '../../src/scene/errors';
import { createStandaloneSceneGraph } from '../../src/testing';

describe('corner radius Yjs round-trip', () => {
  it('round-trips uniform and per-corner tags without collapsing mode identity', () => {
    const graph = createStandaloneSceneGraph();
    const uniform = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(8) },
    });
    const perCorner = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      cornerRadius: {
        cornerRadius: perCornerValue({
          topLeft: 4,
          topRight: 4,
          bottomRight: 4,
          bottomLeft: 4,
        }),
      },
    });
    graph.addNode(uniform);
    graph.addNode(perCorner);

    expect(
      graph.getNode(uniform.id)?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(8));
    expect(
      graph.getNode(perCorner.id)?.components.cornerRadius?.cornerRadius,
    ).toEqual(
      perCornerValue({
        topLeft: 4,
        topRight: 4,
        bottomRight: 4,
        bottomLeft: 4,
      }),
    );
  });
});

function malformedShadow(raw: unknown): () => unknown {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const yNode = new Y.Map<unknown>();
  nodes.set('bad', yNode);
  yNode.set(SYS_ID, 'bad');
  yNode.set(SYS_TYPE, 'rect');
  yNode.set(CORNER_RADIUS, raw);
  return () => rebuildShadow(yNode);
}

describe('corner radius persisted schema', () => {
  it.each([
    8,
    [1, 2, 3, 4],
    { kind: 'other', value: 1 },
    { kind: 'uniform' },
    { kind: 'uniform', value: -1 },
    { kind: 'uniform', value: Number.NaN },
    { kind: 'uniform', value: Number.POSITIVE_INFINITY },
    { kind: 'uniform', value: 1, extra: true },
    { kind: 'per-corner', values: { topLeft: 1, topRight: 2, bottomRight: 3 } },
    {
      kind: 'per-corner',
      values: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: -1 },
    },
    {
      kind: 'per-corner',
      values: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: Infinity },
    },
    {
      kind: 'per-corner',
      values: {
        topLeft: 1,
        topRight: 2,
        bottomRight: 3,
        bottomLeft: 4,
        extra: 5,
      },
    },
  ])('rejects malformed persisted value %#', (raw) => {
    expect(malformedShadow(raw)).toThrow(SceneSchemaError);
  });
});
