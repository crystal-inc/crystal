import { describe, it, expect } from 'vitest';
import type { ViewportState } from '@repo/engine/geometry';
import type { PathVertex } from '@repo/engine/nodes';
import { collectPenCreationChrome } from '../../../src/render-core/chrome/collectPenCreationChrome';
import type { PenPreviewState } from '../../../src/render-core/chrome/penChromeTypes';

function vertex(
  x: number,
  y: number,
  over: Partial<PathVertex> = {},
): PathVertex {
  return {
    x,
    y,
    handleIn: null,
    handleOut: null,
    vertexType: 'straight',
    ...over,
  };
}

const vp: ViewportState = { x: 0, y: 0, scale: 1 };

describe('collectPenCreationChrome', () => {
  it('projects rotated parent anchors, handles and proximity in world space', () => {
    const pen: PenPreviewState = {
      vertices: [
        vertex(10, 20, {
          handleOut: { x: 10, y: 0 },
          handleIn: { x: -10, y: 0 },
        }),
      ],
      completedSubPaths: [],
      cursorWorld: { x: 82, y: 210 },
      parentWorldAffine: { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 200 },
    };
    const { pathVertices, penGuides } = collectPenCreationChrome({
      pen,
      viewport: vp,
    });
    expect(pathVertices[0]).toMatchObject({ ax: 80, ay: 210 });
    expect(pathVertices[1]).toMatchObject({
      ax: 80,
      ay: 210,
      inX: 80,
      inY: 200,
      outX: 80,
      outY: 220,
    });
    expect(penGuides.find((guide) => guide.isHint)).toMatchObject({
      x1: 80,
      y1: 210,
      isConnect: true,
    });
    expect(penGuides.find((guide) => guide.isRubberBand)).toMatchObject({
      x1: 80,
      y1: 210,
      x2: 82,
      y2: 210,
    });
  });

  it('returns empty records when no pen gesture is active', () => {
    expect(collectPenCreationChrome({ pen: null, viewport: vp })).toEqual({
      pathVertices: [],
      penGuides: [],
    });
  });

  it('keeps subpath anchors and handles while the live guide tracks cursor proximity', () => {
    const pen: PenPreviewState = {
      vertices: [
        vertex(10, 20),
        vertex(30, 40, {
          handleOut: { x: 10, y: 0 },
          handleIn: { x: -10, y: 0 },
          vertexType: 'mirrored',
        }),
      ],
      completedSubPaths: [
        { vertices: [vertex(1, 2), vertex(3, 4)], closed: false },
      ],
      cursorWorld: null,
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 200 },
    };
    const read = (cursorWorld: PenPreviewState['cursorWorld']) =>
      collectPenCreationChrome({ pen: { ...pen, cursorWorld }, viewport: vp });

    expect(read(null)).toMatchObject({
      pathVertices: [
        { ax: 101, ay: 202, hasIn: false, hasOut: false },
        { ax: 103, ay: 204, hasIn: false, hasOut: false },
        { ax: 110, ay: 220, hasIn: false, hasOut: false },
        { ax: 130, ay: 240, hasIn: false, hasOut: false },
        {
          ax: 130,
          ay: 240,
          inX: 120,
          inY: 240,
          outX: 140,
          outY: 240,
          hasIn: true,
          hasOut: true,
        },
      ],
      penGuides: [],
    });

    const connected = read({ x: 132, y: 240 }).penGuides;
    expect(connected.find((guide) => guide.isHint)).toMatchObject({
      x1: 130,
      y1: 240,
      isHint: true,
      isConnect: true,
    });
    const nearby = read({ x: 138, y: 240 }).penGuides;
    expect(nearby.find((guide) => guide.isHint)).toMatchObject({
      x1: 130,
      y1: 240,
      isHint: true,
      isConnect: false,
    });
    expect(read({ x: 500, y: 500 }).penGuides).toEqual([
      {
        x1: 130,
        y1: 240,
        x2: 500,
        y2: 500,
        isRubberBand: true,
        isHint: false,
        isConnect: false,
      },
    ]);
  });
});
