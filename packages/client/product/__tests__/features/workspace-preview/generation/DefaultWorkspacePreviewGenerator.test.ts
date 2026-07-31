import { describe, expect, it, vi } from 'vitest';
import type {
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
} from '@repo/workspace';
import { DefaultWorkspacePreviewGenerator } from '@/features/workspace-preview/generation/DefaultWorkspacePreviewGenerator';
import type {
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from '@/features/workspace-preview/generation/types';

const checkpoint = (revision = 'revision-1', firstPageId: string | null = 'page-1') => ({
  snapshot: {
    workspaceId: 'workspace-1', update: new Uint8Array(), stateVector: new Uint8Array(), revision,
  },
  firstPageId,
});

function manifest(overrides: Partial<WorkspacePreviewManifest> = {}): WorkspacePreviewManifest {
  return {
    workspaceId: 'workspace-1' as never,
    preset: 'workspace-card-v1', rendererVersion: '1', width: 960, height: 600,
    targetRevision: 'revision-1', renderedRevision: null, firstPageId: 'page-1',
    reference: 'old-reference' as never, status: 'stale', generatedAt: null,
    lastFailureAt: null, lease: null,
    ...overrides,
  };
}

function fixture(overrides: Partial<WorkspacePreviewRepository> = {}, now = () => 100) {
  const repository = {
    getManifest: vi.fn(async () => null), readAsset: vi.fn(), subscribe: vi.fn(),
    markStale: vi.fn(async () => manifest()),
    beginGeneration: vi.fn(async (input) => ({
      id: 'lease-1', workspaceId: input.workspaceId, sourceRevision: input.sourceRevision,
      firstPageId: input.firstPageId, expiresAt: input.at + input.leaseMs,
    })),
    commitGeneration: vi.fn(async () => manifest({ status: 'fresh' })),
    failGeneration: vi.fn(async () => manifest({ status: 'failed' })),
    ...overrides,
  } as unknown as WorkspacePreviewRepository;
  const renderer: WorkspacePreviewRenderer = {
    render: vi.fn(async () => ({ bytes: new Uint8Array([1]), mimeType: 'image/png' })),
    destroy: vi.fn(async () => undefined),
  };
  const source: WorkspacePreviewSource = { open: vi.fn() };
  return {
    repository, renderer, source,
    generator: new DefaultWorkspacePreviewGenerator({ repository, renderer, source, now }),
  };
}

describe('DefaultWorkspacePreviewGenerator', () => {
  it('owns lease and settlement timestamps through one injected clock', async () => {
    let now = 100;
    const f = fixture({}, () => now);
    vi.mocked(f.renderer.render).mockImplementation(async () => {
      now = 10;
      return { bytes: new Uint8Array([1]), mimeType: 'image/png' };
    });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({ status: 'committed' });

    expect(f.repository.markStale).toHaveBeenCalledWith(expect.objectContaining({ at: 100 }));
    expect(f.repository.beginGeneration).toHaveBeenCalledWith(expect.objectContaining({ at: 100, leaseMs: 45_000 }));
    expect(f.repository.commitGeneration).toHaveBeenCalledWith(expect.objectContaining({ at: 100 }));
  });

  it('returns the durable throttle deadline from a persisted stale manifest', async () => {
    const f = fixture({ getManifest: vi.fn(async () => manifest({ generatedAt: 50 })) });

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'retry', retryAt: 60_050,
    });
    expect(f.repository.beginGeneration).not.toHaveBeenCalled();
  });

  it('returns an active persisted lease expiry and captures after simulated process-death expiry', async () => {
    let now = 100;
    const liveLease = {
      id: 'other-tab', workspaceId: 'workspace-1' as never, sourceRevision: 'revision-1',
      firstPageId: 'page-1', expiresAt: 45_100,
    };
    const f = fixture({
      getManifest: vi.fn(async () => now < liveLease.expiresAt
        ? manifest({ status: 'generating', lease: liveLease })
        : manifest({ status: 'stale', lease: null })),
    }, () => now);

    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({
      status: 'retry', retryAt: liveLease.expiresAt,
    });
    expect(f.renderer.render).not.toHaveBeenCalled();
    now = liveLease.expiresAt;
    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({ status: 'committed' });
  });

  it('treats superseded CAS as normal and preserves a failed generation for later work', async () => {
    const superseded = fixture({ commitGeneration: vi.fn(async () => null) });
    await expect(superseded.generator.generateSnapshot(checkpoint())).resolves.toEqual({ status: 'superseded' });

    const f = fixture();
    vi.mocked(f.renderer.render).mockRejectedValueOnce(new Error('context lost'));
    await expect(f.generator.generateSnapshot(checkpoint())).rejects.toThrow('context lost');
    expect(f.repository.failGeneration).toHaveBeenCalledOnce();
    expect(f.repository.commitGeneration).not.toHaveBeenCalled();
    await expect(f.generator.generateSnapshot(checkpoint('revision-2'))).resolves.toEqual({ status: 'committed' });
  });

  it('never settles a failed lease before the generator clock used to acquire it', async () => {
    let now = 100;
    const f = fixture({}, () => now);
    vi.mocked(f.renderer.render).mockImplementation(async () => {
      now = 10;
      throw new Error('context lost');
    });

    await expect(f.generator.generateSnapshot(checkpoint())).rejects.toThrow('context lost');
    expect(f.repository.failGeneration).toHaveBeenCalledWith(expect.objectContaining({ at: 100 }));
  });

  it('allows a later capture to re-mark stale work after an observation write fails', async () => {
    const f = fixture({ markStale: vi.fn().mockRejectedValueOnce(new Error('idb')).mockResolvedValue(manifest()) });

    await expect(f.generator.markSnapshotStale(checkpoint())).rejects.toThrow('idb');
    await expect(f.generator.generateSnapshot(checkpoint())).resolves.toEqual({ status: 'committed' });
    expect(f.repository.markStale).toHaveBeenCalledTimes(2);
  });

  it('serializes repairs at concurrency one and always releases opened documents', async () => {
    let releaseFirst: (() => void) | undefined;
    const first = {
      captureSnapshot: vi.fn(() => checkpoint('one').snapshot), getPages: vi.fn(() => [{ id: 'page-1' }]),
      destroy: vi.fn(async () => undefined),
    };
    const second = {
      captureSnapshot: vi.fn(() => checkpoint('two').snapshot), getPages: vi.fn(() => [{ id: 'page-1' }]),
      destroy: vi.fn(async () => undefined),
    };
    const f = fixture();
    vi.mocked(f.renderer.render)
      .mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = () => resolve({ bytes: new Uint8Array([1]), mimeType: 'image/png' }); }))
      .mockResolvedValueOnce({ bytes: new Uint8Array([2]), mimeType: 'image/png' });
    vi.mocked(f.source.open).mockResolvedValueOnce(first as never).mockResolvedValueOnce(second as never);

    const one = f.generator.repair('workspace-1' as never);
    const two = f.generator.repair('workspace-1' as never);
    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf('function'));
    expect(f.source.open).toHaveBeenCalledTimes(1);
    releaseFirst?.();
    await Promise.all([one, two]);

    expect(f.source.open).toHaveBeenCalledTimes(2);
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(second.destroy).toHaveBeenCalledOnce();
  });
});
