import { describe, it, expect } from 'vitest';
import { convertPath } from '../convertPath';
import type { FigmaVectorData } from '../parseFigFile';

describe('convertPath', () => {
  it('returns empty subPaths when vectorData is missing', () => {
    const result = convertPath(undefined);
    expect(result.subPaths).toEqual([]);
    expect(result.fillRule).toBe('nonzero');
  });

  it('converts a single straight-line subpath', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
      segments: [{ start: 0, end: 1 }],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0].vertices).toHaveLength(2);
    expect(result.subPaths[0].vertices[0]).toMatchObject({ x: 0, y: 0, handleIn: null, handleOut: null });
    expect(result.subPaths[0].closed).toBe(false);
  });

  it('converts a closed bezier subpath', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 2, y: 0 }, tangentEnd: { x: -2, y: 0 } },
        { start: 1, end: 2 },
        { start: 2, end: 0 },
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0].closed).toBe(true);
    expect(result.subPaths[0].vertices[0].handleOut).toEqual({ x: 2, y: 0 });
    expect(result.subPaths[0].vertices[1].handleIn).toEqual({ x: -2, y: 0 });
  });

  it('maps EVENODD windingRule to evenodd fillRule', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }],
      segments: [],
      regions: [{ loops: [[0]], windingRule: 'EVENODD' }],
    };
    expect(convertPath(vd).fillRule).toBe('evenodd');
  });

  it('splits disconnected segments into separate subpaths', () => {
    // Two unrelated edges: (0,0)→(1,0) and (5,5)→(6,5). The walker cannot
    // chain them, so each ends up as its own open subpath.
    const vd: FigmaVectorData = {
      vertices: [
        { x: 0, y: 0 }, { x: 1, y: 0 },
        { x: 5, y: 5 }, { x: 6, y: 5 },
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 2, end: 3 },
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(2);
    expect(result.subPaths.every((sp) => !sp.closed)).toBe(true);
  });
});

import { convertFigmaTree } from '../convertNode';
import type { FigmaTreeNode } from '../buildTree';

describe('convertPath — node routing', () => {
  it('VECTOR without children becomes a path node with subPaths', () => {
    const vector: FigmaTreeNode = {
      type: 'VECTOR',
      node: {
        name: 'Icon',
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        size: { x: 24, y: 24 },
        vectorData: {
          vertices: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 12, y: 24 }],
          segments: [
            { start: 0, end: 1 },
            { start: 1, end: 2 },
            { start: 2, end: 0 },
          ],
        },
      } as FigmaTreeNode['node'],
      children: [],
    };

    const { nodes } = convertFigmaTree([vector], [], new Map());
    const pathNode = nodes.find((n) => n.type === 'path');
    expect(pathNode, 'VECTOR must produce a path node').toBeDefined();
    expect(pathNode?.components.path?.subPaths).toHaveLength(1);
    expect(pathNode?.components.path?.subPaths[0].closed).toBe(true);
  });
});
