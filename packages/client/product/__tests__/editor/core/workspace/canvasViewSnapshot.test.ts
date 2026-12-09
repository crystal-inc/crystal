import { describe, expect, it } from 'vitest';
import { decodeCanvasViewSnapshot } from '@/features/editor/core/workspace/canvasViewSnapshot';

/** A snapshot as clients before per-page cameras stored it. */
const OLD = {
  workspaceId: 'w',
  pageId: 'p',
  camera: { x: 10, y: 20, scale: 2 },
  selection: { targets: [{ kind: 'node', nodeId: 'n' }] },
};

describe('decodeCanvasViewSnapshot across releases', () => {
  it('reads a snapshot stored before per-page cameras unchanged', () => {
    const decoded = decodeCanvasViewSnapshot(OLD, 'w');
    expect(decoded).toMatchObject({
      pageId: 'p',
      camera: { x: 10, y: 20, scale: 2 },
    });
    expect(decoded).not.toHaveProperty('pageCameras');
  });

  it('keeps valid page cameras, and drops only them when one is invalid', () => {
    const pageCameras = { q: { x: 1, y: 2, scale: 0.5 } };
    expect(
      decodeCanvasViewSnapshot({ ...OLD, pageCameras }, 'w')?.pageCameras,
    ).toEqual(pageCameras);
    const broken = decodeCanvasViewSnapshot(
      { ...OLD, pageCameras: { ...pageCameras, r: { x: 1, y: 2, scale: 0 } } },
      'w',
    );
    expect(broken).toMatchObject({ pageId: 'p', camera: OLD.camera });
    expect(broken).not.toHaveProperty('pageCameras');
  });
});
