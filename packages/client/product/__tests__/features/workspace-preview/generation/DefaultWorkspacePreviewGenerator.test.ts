import { describe, expect, it, vi } from 'vitest';
import type { WorkspacePreviewRepository } from '@repo/workspace';
import { DefaultWorkspacePreviewGenerator } from '@/features/workspace-preview/generation/DefaultWorkspacePreviewGenerator';
import type { WorkspacePreviewRenderer, WorkspacePreviewSource } from '@/features/workspace-preview/generation/types';

const checkpoint = (revision = 'revision-1', firstPageId: string | null = 'page-1') => ({
  snapshot: { workspaceId: 'workspace-1', update: new Uint8Array(), stateVector: new Uint8Array(), revision },
  firstPageId,
});

function fixture(overrides: Partial<WorkspacePreviewRepository> = {}) {
  const repository = {
    getManifest: vi.fn(), readAsset: vi.fn(), subscribe: vi.fn(),
    markStale: vi.fn(async () => ({})),
    beginGeneration: vi.fn(async (input) => ({ id: 'lease-1', workspaceId: input.workspaceId, sourceRevision: input.sourceRevision, firstPageId: input.firstPageId, expiresAt: input.at + input.leaseMs })),
    commitGeneration: vi.fn(async () => ({})),
    failGeneration: vi.fn(async () => ({})),
    ...overrides,
  } as unknown as WorkspacePreviewRepository;
  const renderer: WorkspacePreviewRenderer = { render: vi.fn(async () => ({ bytes: new Uint8Array([1]), mimeType: 'image/png' })), destroy: vi.fn(async () => undefined) };
  const source: WorkspacePreviewSource = { open: vi.fn() };
  return { repository, renderer, source, generator: new DefaultWorkspacePreviewGenerator({ repository, renderer, source, now: () => 10 }) };
}

describe('DefaultWorkspacePreviewGenerator', () => {
  it('marks a checkpoint stale before leasing, rendering, and committing its PNG', async () => {
    const f = fixture();

    await expect(f.generator.generateSnapshot(checkpoint(), 100)).resolves.toBe('committed');

    expect(f.repository.markStale).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace-1', sourceRevision: 'revision-1', firstPageId: 'page-1', at: 100 }));
    expect(f.repository.beginGeneration).toHaveBeenCalledWith(expect.objectContaining({ sourceRevision: 'revision-1', firstPageId: 'page-1', leaseMs: 45_000 }));
    expect(f.renderer.render).toHaveBeenCalledWith(expect.objectContaining({ snapshot: checkpoint().snapshot, width: 960, height: 600 }));
    expect(f.repository.commitGeneration).toHaveBeenCalledOnce();
  });

  it('recovers after an unavailable or expired lease and treats superseded CAS as normal', async () => {
    const busy = fixture({ beginGeneration: vi.fn().mockResolvedValueOnce(null).mockImplementation(async (input) => ({ id: 'replacement-lease', workspaceId: input.workspaceId, sourceRevision: input.sourceRevision, firstPageId: input.firstPageId, expiresAt: input.at + input.leaseMs })) });
    await expect(busy.generator.generateSnapshot(checkpoint(), 1)).resolves.toBe('busy');
    expect(busy.renderer.render).not.toHaveBeenCalled();
    await expect(busy.generator.generateSnapshot(checkpoint(), 45_001)).resolves.toBe('committed');

    const superseded = fixture({ commitGeneration: vi.fn(async () => null) });
    await expect(superseded.generator.generateSnapshot(checkpoint(), 1)).resolves.toBe('superseded');
  });

  it('records a best-effort failure without making subsequent captures fail', async () => {
    const f = fixture();
    vi.mocked(f.renderer.render).mockRejectedValueOnce(new Error('context lost'));

    await expect(f.generator.generateSnapshot(checkpoint(), 1)).rejects.toThrow('context lost');
    expect(f.repository.failGeneration).toHaveBeenCalledOnce();
    expect(f.repository.commitGeneration).not.toHaveBeenCalled();
    await expect(f.generator.generateSnapshot(checkpoint('revision-2'), 2)).resolves.toBe('committed');
  });

  it('serializes stale observations so a slower old write cannot overwrite a newer revision', async () => {
    let releaseOld: (() => void) | undefined;
    const oldWrite = new Promise<void>((resolve) => { releaseOld = resolve; });
    const f = fixture({ markStale: vi.fn(({ sourceRevision }) => sourceRevision === 'old' ? oldWrite.then(() => ({})) : Promise.resolve({})) });

    const old = f.generator.markSnapshotStale(checkpoint('old'));
    const newer = f.generator.markSnapshotStale(checkpoint('new'));
    releaseOld?.();
    await Promise.all([old, newer]);

    expect(f.repository.markStale).toHaveBeenNthCalledWith(1, expect.objectContaining({ sourceRevision: 'old' }));
    expect(f.repository.markStale).toHaveBeenNthCalledWith(2, expect.objectContaining({ sourceRevision: 'new' }));
  });

  it('repairs from a freshly opened persisted document and always releases it', async () => {
    const f = fixture();
    const document = { captureSnapshot: vi.fn(() => checkpoint('persisted').snapshot), getPages: vi.fn(() => [{ id: 'first-page' }]), destroy: vi.fn(async () => undefined) };
    vi.mocked(f.source.open).mockResolvedValue(document as never);

    await f.generator.repair('workspace-1' as never, 1);

    expect(f.renderer.render).toHaveBeenCalledWith(expect.objectContaining({ snapshot: checkpoint('persisted').snapshot }));
    expect(document.destroy).toHaveBeenCalledOnce();
  });

  it('releases a repaired document when rendering fails', async () => {
    const f = fixture();
    const document = { captureSnapshot: vi.fn(() => checkpoint('persisted').snapshot), getPages: vi.fn(() => [{ id: 'first-page' }]), destroy: vi.fn(async () => undefined) };
    vi.mocked(f.source.open).mockResolvedValue(document as never);
    vi.mocked(f.renderer.render).mockRejectedValueOnce(new Error('offline'));

    await expect(f.generator.repair('workspace-1' as never, 1)).rejects.toThrow('offline');
    expect(document.destroy).toHaveBeenCalledOnce();
  });
});
