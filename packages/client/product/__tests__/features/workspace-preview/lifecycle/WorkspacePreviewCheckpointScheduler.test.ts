import { describe, expect, it, vi } from 'vitest';
import { WorkspacePreviewCheckpointScheduler } from '@/features/workspace-preview/lifecycle/WorkspacePreviewCheckpointScheduler';
import type { WorkspacePreviewGenerator } from '@/features/workspace-preview/generation/types';

const checkpoint = (workspaceId = 'workspace-1', revision = 'r1') => ({
  snapshot: { workspaceId, update: new Uint8Array(), stateVector: new Uint8Array(), revision },
  firstPageId: 'page-1',
});

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function fixture() {
  let now = 0;
  const generator: WorkspacePreviewGenerator = {
    markSnapshotStale: vi.fn(async () => undefined),
    generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
    repair: vi.fn(async () => undefined),
  };
  const scheduler = new WorkspacePreviewCheckpointScheduler({
    workspaceId: 'workspace-1' as never,
    generator,
    now: () => now,
    timers: { setTimeout, clearTimeout },
  });
  return {
    generator,
    scheduler,
    advance: (ms: number) => { now += ms; vi.advanceTimersByTime(ms); },
  };
}

describe('WorkspacePreviewCheckpointScheduler', () => {
  it('keeps stale-write failure contained and lets the later capture retry', async () => {
    vi.useFakeTimers();
    const f = fixture();
    vi.mocked(f.generator.markSnapshotStale).mockRejectedValueOnce(new Error('idb'));

    f.scheduler.documentChanged(checkpoint());
    f.advance(20_000);
    await settle();

    expect(f.generator.generateSnapshot).toHaveBeenCalledWith(checkpoint());
    vi.useRealTimers();
  });

  it('resets the idle window and reschedules an explicit durable retry deadline', async () => {
    vi.useFakeTimers();
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot)
      .mockResolvedValueOnce({ status: 'retry', retryAt: 80_000 })
      .mockResolvedValueOnce({ status: 'committed' });

    f.scheduler.documentChanged(checkpoint('workspace-1', 'r1'));
    f.advance(10_000);
    f.scheduler.documentChanged(checkpoint('workspace-1', 'r2'));
    f.advance(19_999);
    await settle();
    expect(f.generator.generateSnapshot).not.toHaveBeenCalled();
    f.advance(1);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(1);
    f.advance(49_999);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(1);
    f.advance(1);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('is explicitly single-workspace and never starts a second concurrent capture', async () => {
    vi.useFakeTimers();
    let release: (() => void) | undefined;
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot).mockImplementationOnce(() =>
      new Promise((resolve) => { release = () => resolve({ status: 'committed' }); }),
    );

    f.scheduler.documentChanged(checkpoint());
    f.advance(20_000);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();
    expect(() => f.scheduler.documentChanged(checkpoint('workspace-2'))).toThrow(
      'WorkspacePreviewCheckpointScheduler accepts one workspace only.',
    );
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();
    release?.();
    await settle();
    vi.useRealTimers();
  });

  it('keeps hidden work stale-only and returns from final flush without waiting for rendering', async () => {
    vi.useFakeTimers();
    const f = fixture();
    let release: (() => void) | undefined;
    vi.mocked(f.generator.generateSnapshot).mockImplementation(() =>
      new Promise((resolve) => { release = () => resolve({ status: 'committed' }); }),
    );
    f.scheduler.setCaptureAllowed(false);
    f.scheduler.documentChanged(checkpoint());
    f.advance(60_000);
    await settle();
    expect(f.generator.generateSnapshot).not.toHaveBeenCalled();

    f.scheduler.setCaptureAllowed(true);
    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();
    f.scheduler.dispose();
    release?.();
    vi.useRealTimers();
  });
});
