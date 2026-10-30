import { describe, expect, it } from 'vitest';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { resizeNodeGeometry } from '@repo/engine/geometry';
import { curvedPath } from './_resizePathFixture';

describe('resizeNodeGeometry', () => {
  it('stretches all contours and relative handles without changing the baseline or other components', () => {
    const node = curvedPath();
    const before = structuredClone(node.components.path);
    const geometry = resizeNodeGeometry(node, { width: 200, height: 40 });
    expect(geometry).toEqual({
      path: {
        fillRule: 'evenodd',
        subPaths: [
          {
            closed: true,
            vertices: [
              {
                x: 20,
                y: 10,
                handleIn: { x: -10, y: -2 },
                handleOut: { x: 30, y: 4 },
                vertexType: 'straight',
              },
              {
                x: 180,
                y: 30,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
          {
            closed: false,
            vertices: [
              {
                x: 50,
                y: 20,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      },
    });
    expect(node.components.path).toEqual(before);
    expect(
      resizeNodeGeometry(node, { width: 100, height: 80 }),
    ).toBeUndefined();
  });

  it.each(['line', 'arrow'] as const)(
    'rescales %s points while leaving endpoint styles alone',
    (type) => {
      const node = createNode(type, {
        transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        points: {
          points: [
            [0, 10],
            [100, 20],
          ],
        },
        endpoints: { start: 'round', end: 'arrow' },
      });
      expect(resizeNodeGeometry(node, { width: 200, height: 10 })).toEqual({
        points: {
          points: [
            [0, 5],
            [200, 10],
          ],
        },
      });
      expect(node.components.endpoints).toEqual({
        start: 'round',
        end: 'arrow',
      });
    },
  );

  it.each([
    'frame',
    'group',
    'rect',
    'ellipse',
    'polygon',
    'star',
    'text',
    'image',
    'slice',
    'section',
  ] satisfies NodeType[])(
    '%s keeps its existing box-derived or dedicated geometry rules',
    (type) => {
      expect(
        resizeNodeGeometry(createNode(type), { width: 200, height: 50 }),
      ).toBeUndefined();
    },
  );

  it('preserves a zero-extent axis without producing non-finite anchors or handles', () => {
    const node = curvedPath();
    node.components.transform.width = 0;
    const resized = resizeNodeGeometry(node, { width: 200, height: 40 });
    expect(resized?.path?.subPaths[0]?.vertices[0]).toMatchObject({
      x: 10,
      y: 10,
      handleIn: { x: -5, y: -2 },
      handleOut: { x: 15, y: 4 },
    });
  });
});
