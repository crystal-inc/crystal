import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { planContourEdit } from '../../src/operations/planContourEdit';

const pathNode = () =>
  createNode('path', {
    path: {
      fillRule: 'evenodd',
      subPaths: [
        {
          closed: true,
          vertices: [
            {
              x: 1,
              y: 2,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
          ],
        },
      ],
    },
  });

describe('planContourEdit', () => {
  it('keeps the source node and fill rule while planning one point edit', () => {
    const node = pathNode();
    const planned = planContourEdit(node, {
      kind: 'set-vertex',
      at: { subPathIndex: 0, vertexIndex: 0 },
      changes: { x: 8 },
    });

    expect(planned.kind).toBe('edit');
    if (planned.kind !== 'edit') return;
    expect(planned.intent.target).toEqual({ kind: 'node', nodeId: node.id });
    expect(planned.intent.value[0]!.vertices[0]!.x).toBe(8);
    expect(node.components.path!.subPaths[0]!.vertices[0]!.x).toBe(1);
    expect(node.components.path!.fillRule).toBe('evenodd');
  });

  it('does not write parametric geometry before same-node conversion exists', () => {
    const rect = createNode('rect');
    expect(
      planContourEdit(rect, {
        kind: 'toggle-closed',
        subPathIndex: 0,
      }),
    ).toEqual({ kind: 'unsupported' });
  });

  it('signals when deleting the last contour leaves nothing to edit', () => {
    const planned = planContourEdit(pathNode(), {
      kind: 'remove-vertices',
      vertices: [{ subPathIndex: 0, vertexIndex: 0 }],
    });
    expect(planned).toEqual({ kind: 'empty' });
  });
});
