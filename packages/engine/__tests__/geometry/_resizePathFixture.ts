import { createNode } from '@repo/engine/nodes';

export function curvedPath() {
  return createNode('path', {
    transform: {
      x: 17,
      y: -9,
      width: 100,
      height: 80,
      rotation: 37,
      skew: 12,
      flipHorizontal: true,
    },
    path: {
      fillRule: 'evenodd',
      subPaths: [
        {
          closed: true,
          vertices: [
            {
              x: 10,
              y: 20,
              handleIn: { x: -5, y: -4 },
              handleOut: { x: 15, y: 8 },
              vertexType: 'straight',
            },
            {
              x: 90,
              y: 60,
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
              x: 25,
              y: 40,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
          ],
        },
      ],
    },
  });
}
