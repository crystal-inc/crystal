import { describe, it, expect } from 'vitest';
import type { ViewportState } from '@repo/engine/geometry';
import type { PathVertex } from '@repo/engine/nodes';
import { collectPenCreationChrome } from '../../../src/render-core/chrome/collectPenCreationChrome';
import type { PenPreviewState } from '../../../src/render-core/chrome/penChromeTypes';

function vertex(x: number, y: number, over: Partial<PathVertex> = {}): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight', ...over };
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

  it('emits a vertex square per placed vertex (current + completed sub-paths)', () => {
    const pen: PenPreviewState = {
      vertices: [vertex(10, 20), vertex(30, 40)],
      completedSubPaths: [{ vertices: [vertex(1, 2), vertex(3, 4)], closed: false }],
      cursorWorld: null,
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 200 },
    };
    const { pathVertices } = collectPenCreationChrome({ pen, viewport: vp });
    // 2 completed + 2 current = 4 anchors, each offset by the parent offset, no
    // handles (none has a handleOut), no rotation.
    expect(pathVertices).toHaveLength(4);
    expect(pathVertices[0]).toMatchObject({ ax: 101, ay: 202, hasIn: false, hasOut: false });
    expect(pathVertices[1]).toMatchObject({ ax: 103, ay: 204 });
    expect(pathVertices[2]).toMatchObject({ ax: 110, ay: 220 });
    expect(pathVertices[3]).toMatchObject({ ax: 130, ay: 240 });
  });

  it('emits the last vertex bezier handles as an extra path-vertex record', () => {
    const pen: PenPreviewState = {
      vertices: [
        vertex(0, 0),
        vertex(50, 50, { handleOut: { x: 10, y: 0 }, handleIn: { x: -10, y: 0 }, vertexType: 'mirrored' }),
      ],
      completedSubPaths: [],
      cursorWorld: null,
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    };
    const { pathVertices } = collectPenCreationChrome({ pen, viewport: vp });
    // 2 anchor squares + 1 handle-bearing record for the last vertex.
    expect(pathVertices).toHaveLength(3);
    const handleRec = pathVertices[2]!;
    expect(handleRec).toMatchObject({
      ax: 50,
      ay: 50,
      outX: 60, // 50 + 10
      outY: 50,
      inX: 40, // 50 - 10
      inY: 50,
      hasIn: true,
      hasOut: true,
    });
  });

  it('emits the rubber-band segment from the last vertex to the cursor', () => {
    const pen: PenPreviewState = {
      vertices: [vertex(10, 10), vertex(20, 20)],
      completedSubPaths: [],
      cursorWorld: { x: 200, y: 300 },
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 5 },
    };
    const { penGuides } = collectPenCreationChrome({ pen, viewport: vp });
    const rubber = penGuides.find((g) => g.isRubberBand);
    expect(rubber).toMatchObject({
      x1: 25, // last vertex 20 + parent translation 5
      y1: 25,
      x2: 200, // cursor is already world
      y2: 300,
      isRubberBand: true,
      isHint: false,
      isConnect: false,
    });
  });

  it('emits a hint ring when the cursor is near a vertex and a connect cross when very near', () => {
    // Cursor sits 2 world-units from vertex (50,50) — within CONNECT_DIST (5px @
    // scale 1) so both the hint and connect flags are set.
    const pen: PenPreviewState = {
      vertices: [vertex(0, 0), vertex(50, 50)],
      completedSubPaths: [],
      cursorWorld: { x: 52, y: 50 },
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    };
    const { penGuides } = collectPenCreationChrome({ pen, viewport: vp });
    const hint = penGuides.find((g) => g.isHint);
    expect(hint).toMatchObject({ x1: 50, y1: 50, isHint: true, isConnect: true });
  });

  it('emits a hint ring without connect when near but outside the connect radius', () => {
    // 8 world-units away: within HINT_DIST (12px) but outside CONNECT_DIST (5px).
    const pen: PenPreviewState = {
      vertices: [vertex(0, 0), vertex(50, 50)],
      completedSubPaths: [],
      cursorWorld: { x: 58, y: 50 },
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    };
    const { penGuides } = collectPenCreationChrome({ pen, viewport: vp });
    const hint = penGuides.find((g) => g.isHint);
    expect(hint).toMatchObject({ x1: 50, y1: 50, isHint: true, isConnect: false });
  });

  it('emits no hint when the cursor is far from every vertex', () => {
    const pen: PenPreviewState = {
      vertices: [vertex(0, 0), vertex(50, 50)],
      completedSubPaths: [],
      cursorWorld: { x: 500, y: 500 },
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    };
    const { penGuides } = collectPenCreationChrome({ pen, viewport: vp });
    expect(penGuides.some((g) => g.isHint)).toBe(false);
    // The rubber band is still present.
    expect(penGuides.some((g) => g.isRubberBand)).toBe(true);
  });
});
