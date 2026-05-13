import { describe, it, expect } from 'vitest';
import { convertPath } from '../convertPath';
import { convertFigmaTree } from '../convertNode';
import type { FigmaVectorData } from '../parseFigFile';
import { treeNode } from './_fixtures';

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

  it('drops segments referencing out-of-range vertex indices (start overshoot)', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
      segments: [
        { start: 5, end: 1 }, // start out of range — drop
        { start: 0, end: 1 }, // valid
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0].vertices.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y))).toBe(true);
  });

  it('drops segments with negative vertex indices', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
      segments: [
        { start: -1, end: 0 }, // negative — drop
        { start: 0, end: 1 }, // valid
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
  });

  it('returns empty result when every segment is out of range', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }],
      segments: [
        { start: 5, end: 7 },
        { start: 10, end: 12 },
      ],
    };
    expect(convertPath(vd).subPaths).toEqual([]);
  });
});

describe('convertPath — node routing', () => {
  it('VECTOR without children becomes a path node with subPaths', () => {
    const vector = treeNode('VECTOR', 'Icon', {
      size: { x: 24, y: 24 },
      vectorData: {
        vertices: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 12, y: 24 }],
        segments: [
          { start: 0, end: 1 },
          { start: 1, end: 2 },
          { start: 2, end: 0 },
        ],
      },
    });

    const { nodes } = convertFigmaTree([vector], [], new Map());
    const pathNode = nodes.find((n) => n.type === 'path');
    expect(pathNode, 'VECTOR must produce a path node').toBeDefined();
    expect(pathNode?.components.path?.subPaths).toHaveLength(1);
    expect(pathNode?.components.path?.subPaths[0].closed).toBe(true);
  });
});
