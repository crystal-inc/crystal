import { describe, expect, it, vi } from 'vitest';
import {
  WebWorkspacePreviewRenderer,
  type WebWorkspacePreviewRendererDependencies,
} from '@/features/workspace-preview/generation/WebWorkspacePreviewRenderer';
import { WORKSPACE_PREVIEW_HEIGHT, WORKSPACE_PREVIEW_WIDTH } from '@/features/workspace-preview/config';

const snapshot = {
  workspaceId: 'workspace-1', update: new Uint8Array(), stateVector: new Uint8Array(), revision: 'r1',
};

function createFixture(overrides: Partial<WebWorkspacePreviewRendererDependencies> = {}) {
  const calls: string[] = [];
  const heap = new Uint8Array(128);
  heap.set([137, 80, 78, 71], 16);
  const host = {
    applyDeltas: vi.fn(() => 0),
    rasterExport: {
      _export_node: vi.fn(() => 16), _export_node_len: vi.fn(() => 4),
      _export_region: vi.fn(() => { calls.push('region'); return 16; }),
      _export_node_pdf: vi.fn(() => 16), _export_node_pdf_len: vi.fn(() => 4), HEAPU8: heap,
    },
    isContextLost: vi.fn(() => false),
    registerAsset: vi.fn(),
    registerFont: vi.fn(),
    teardown: vi.fn(),
  };
  const serializer = {
    serializeBulk: vi.fn(() => new ArrayBuffer(2)),
    resolveAssetId: vi.fn(() => 17),
    resolveFontId: vi.fn(() => 23),
    dispose: vi.fn(),
  };
  const clone = {
    getPages: vi.fn(() => [{ sceneGraph: {} }]),
    destroy: vi.fn(() => Promise.resolve()),
  };
  const dependencies: WebWorkspacePreviewRendererDependencies = {
    createCanvas: () => ({ width: 0, height: 0 }) as HTMLCanvasElement,
    loadRenderCore: vi.fn(() => Promise.resolve(host)),
    createEphemeralFromSnapshot: vi.fn(() => Promise.resolve(clone as never)),
    createLocalScene: vi.fn(() => ({} as never)),
    createSerializer: vi.fn(() => serializer as never),
    collectResources: vi.fn(async () => ({
      images: [{ src: 'image-1', bytes: new Uint8Array([1]) }],
      fonts: [{ family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([2]) }],
    })),
    createPlan: vi.fn(() => ({ viewport: { x: 10, y: 20, scale: 2 }, contentBounds: null, background: '#fafafa' })),
    ...overrides,
  };
  return { calls, host, serializer, clone, dependencies };
}

describe('WebWorkspacePreviewRenderer', () => {
  it('renders the clone first page through one bulk delta and publishes one complete PNG frame', async () => {
    const fixture = createFixture();
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render({ snapshot, width: WORKSPACE_PREVIEW_WIDTH, height: WORKSPACE_PREVIEW_HEIGHT, fillRatio: 0.88, background: '#fafafa' }))
      .resolves.toEqual({ bytes: new Uint8Array([137, 80, 78, 71]), mimeType: 'image/png' });

    expect(fixture.clone.getPages).toHaveBeenCalledOnce();
    expect(fixture.serializer.serializeBulk).toHaveBeenCalledOnce();
    expect(fixture.host.registerAsset).toHaveBeenCalledWith(17, new Uint8Array([1]));
    expect(fixture.host.registerFont).toHaveBeenCalledWith(23, new Uint8Array([2]), { weight: 400, italic: false });
    expect(fixture.calls).toEqual(['region']);
    expect(fixture.host.rasterExport._export_region).toHaveBeenCalledWith(10, 20, 2, 960, 600, 1, expect.any(Number));
    expect(fixture.serializer.dispose).toHaveBeenCalledOnce();
    expect(fixture.clone.destroy).toHaveBeenCalledOnce();
  });

  it('serializes concurrent jobs and continues after a failed job', async () => {
    let calls = 0;
    const fixture = createFixture({
      createPlan: vi.fn(() => {
        calls += 1;
        if (calls === 1) throw new Error('plan failed');
        return { viewport: { x: 10, y: 20, scale: 2 }, contentBounds: null, background: '#fafafa' };
      }),
    });
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    const first = renderer.render({ snapshot, width: WORKSPACE_PREVIEW_WIDTH, height: WORKSPACE_PREVIEW_HEIGHT, fillRatio: 0.88, background: '#fafafa' });
    const second = renderer.render({ snapshot, width: WORKSPACE_PREVIEW_WIDTH, height: WORKSPACE_PREVIEW_HEIGHT, fillRatio: 0.88, background: '#fafafa' });

    await expect(first).rejects.toThrow('plan failed');
    await expect(second).resolves.toEqual({ bytes: new Uint8Array([137, 80, 78, 71]), mimeType: 'image/png' });
    expect(calls).toBe(2);
  });

  it.each([
    ['context loss', (host: { isContextLost: ReturnType<typeof vi.fn> }) => host.isContextLost.mockReturnValue(true)],
    ['empty region export', (host: { rasterExport: { _export_node_len: ReturnType<typeof vi.fn> } }) => host.rasterExport._export_node_len.mockReturnValue(0)],
  ])('rejects %s without publishing bytes', async (_, configure) => {
    const fixture = createFixture();
    configure(fixture.host);
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render({ snapshot, width: WORKSPACE_PREVIEW_WIDTH, height: WORKSPACE_PREVIEW_HEIGHT, fillRatio: 0.88, background: '#fafafa' })).rejects.toThrow();
    if (fixture.host.isContextLost()) expect(fixture.host.rasterExport._export_region).not.toHaveBeenCalled();
  });

  it('preserves the canonical export-channel detail when the region ABI is unavailable', async () => {
    const fixture = createFixture();
    delete (
      fixture.host.rasterExport as typeof fixture.host.rasterExport & {
        _export_region?: typeof fixture.host.rasterExport._export_region;
      }
    )._export_region;
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(
      renderer.render({
        snapshot,
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
        fillRatio: 0.88,
        background: '#fafafa',
      }),
    ).rejects.toThrow('render-core region export is unavailable');
  });
});
