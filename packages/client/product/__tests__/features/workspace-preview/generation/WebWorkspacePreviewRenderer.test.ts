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
  const host = {
    applyDeltas: vi.fn(() => 0),
    setViewport: vi.fn(() => calls.push('viewport')),
    setBackground: vi.fn(() => calls.push('background')),
    setChrome: vi.fn((bytes: Uint8Array) => { expect(bytes).toEqual(new Uint8Array()); calls.push('chrome'); }),
    cleanModifiers: vi.fn(() => calls.push('modifiers')),
    render: vi.fn(() => 0),
    readFrame: vi.fn(() => ({
      data: new Uint8ClampedArray(WORKSPACE_PREVIEW_WIDTH * WORKSPACE_PREVIEW_HEIGHT * 4),
      width: WORKSPACE_PREVIEW_WIDTH,
      height: WORKSPACE_PREVIEW_HEIGHT,
    })),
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
    collectResources: vi.fn(() => ({
      images: [{ src: 'image-1', bytes: new Uint8Array([1]) }],
      fonts: [{ family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([2]) }],
    })),
    bootstrapBundledFonts: vi.fn(() => Promise.resolve()),
    createPlan: vi.fn(() => ({ viewport: { x: 10, y: 20, scale: 2 }, contentBounds: null, background: '#fafafa' })),
    encodePng: vi.fn(() => Promise.resolve(new Uint8Array([137, 80, 78, 71]))),
    now: vi.fn(() => 1),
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
    expect(fixture.calls).toEqual(['background', 'viewport', 'chrome', 'modifiers']);
    expect(fixture.host.readFrame).toHaveBeenCalledWith(WORKSPACE_PREVIEW_WIDTH, WORKSPACE_PREVIEW_HEIGHT);
    expect(fixture.serializer.dispose).toHaveBeenCalledOnce();
    expect(fixture.clone.destroy).toHaveBeenCalledOnce();
  });

  it('serializes concurrent jobs and continues after a failed job', async () => {
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    let releaseFirst: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let markFirstStarted: (() => void) | undefined;
    const waitingForFirst = new Promise<void>((resolve) => { markFirstStarted = resolve; });
    const fixture = createFixture({
      encodePng: vi.fn(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        calls += 1;
        if (calls === 1) {
          markFirstStarted!();
          await firstStarted;
        }
        active -= 1;
        if (calls === 1) throw new Error('encode failed');
        return new Uint8Array([1]);
      }),
    });
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    const first = renderer.render({ snapshot, width: WORKSPACE_PREVIEW_WIDTH, height: WORKSPACE_PREVIEW_HEIGHT, fillRatio: 0.88, background: '#fafafa' });
    const second = renderer.render({ snapshot, width: WORKSPACE_PREVIEW_WIDTH, height: WORKSPACE_PREVIEW_HEIGHT, fillRatio: 0.88, background: '#fafafa' });

    await waitingForFirst;
    expect(calls).toBe(1);
    releaseFirst!();
    await expect(first).rejects.toThrow('encode failed');
    await expect(second).resolves.toEqual({ bytes: new Uint8Array([1]), mimeType: 'image/png' });
    expect(maxActive).toBe(1);
  });

  it.each([
    ['context loss', (host: { isContextLost: ReturnType<typeof vi.fn> }) => host.isContextLost.mockReturnValue(true)],
    ['missing readback', (host: { readFrame: ReturnType<typeof vi.fn> }) => host.readFrame.mockReturnValue(null)],
    ['unfinished render', (host: { render: ReturnType<typeof vi.fn> }) => host.render.mockReturnValue(1)],
  ])('rejects %s without encoding or publishing bytes', async (_, configure) => {
    const fixture = createFixture();
    configure(fixture.host);
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render({ snapshot, width: WORKSPACE_PREVIEW_WIDTH, height: WORKSPACE_PREVIEW_HEIGHT, fillRatio: 0.88, background: '#fafafa' })).rejects.toThrow();
    expect(fixture.dependencies.encodePng).not.toHaveBeenCalled();
  });
});
