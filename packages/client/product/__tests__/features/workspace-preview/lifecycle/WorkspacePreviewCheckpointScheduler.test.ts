import { describe, expect, it, vi } from 'vitest';
import { WorkspacePreviewCheckpointScheduler } from '@/features/workspace-preview/lifecycle/WorkspacePreviewCheckpointScheduler';
import type { WorkspacePreviewGenerator } from '@/features/workspace-preview/generation/types';

const checkpoint = (revision = 'r1') => ({ snapshot: { workspaceId: 'workspace-1', update: new Uint8Array(), stateVector: new Uint8Array(), revision }, firstPageId: 'page-1' });

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function fixture() {
  let now = 0;
  const generator: WorkspacePreviewGenerator = { markSnapshotStale: vi.fn(async () => undefined), generateSnapshot: vi.fn(async () => 'committed'), repair: vi.fn(async () => undefined) };
  const scheduler = new WorkspacePreviewCheckpointScheduler({ generator, now: () => now, timers: { setTimeout, clearTimeout } });
  return { generator, scheduler, advance: (ms: number) => { now += ms; vi.advanceTimersByTime(ms); } };
}

describe('WorkspacePreviewCheckpointScheduler', () => {
  it('marks each change stale immediately and coalesces edits into one idle capture', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.scheduler.documentChanged(checkpoint('r1'));
    f.advance(10_000);
    f.scheduler.documentChanged(checkpoint('r2'));
    await settle();
    expect(f.generator.markSnapshotStale).toHaveBeenCalledTimes(2);
    f.advance(19_999);
    expect(f.generator.generateSnapshot).not.toHaveBeenCalled();
    f.advance(1);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledWith(checkpoint('r2'), expect.any(Number));
    vi.useRealTimers();
  });

  it('does not start successful captures more often than the minimum interval', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.scheduler.documentChanged(checkpoint('r1')); f.advance(20_000); await settle();
    f.scheduler.documentChanged(checkpoint('r2')); f.advance(20_000); await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(1);
    f.advance(40_000); await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('coalesces an edit that arrives during a render and permits later work after failure', async () => {
    vi.useFakeTimers();
    let release: (() => void) | undefined;
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve('committed'); })).mockRejectedValueOnce(new Error('temporary'));
    f.scheduler.documentChanged(checkpoint('r1')); f.advance(20_000); await settle();
    f.scheduler.documentChanged(checkpoint('r2')); f.advance(20_000); release?.(); await settle();
    f.advance(60_000); await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledWith(checkpoint('r2'), expect.any(Number));
    f.scheduler.documentChanged(checkpoint('r3')); f.advance(60_000); await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it('makes hidden work stale-only and returns from final flush without waiting for rendering', async () => {
    vi.useFakeTimers();
    const f = fixture();
    let release: (() => void) | undefined;
    vi.mocked(f.generator.generateSnapshot).mockImplementation(() => new Promise((resolve) => { release = () => resolve('committed'); }));
    f.scheduler.setCaptureAllowed(false);
    f.scheduler.documentChanged(checkpoint()); f.advance(60_000); await settle();
    expect(f.generator.generateSnapshot).not.toHaveBeenCalled();
    f.scheduler.setCaptureAllowed(true);
    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();
    f.scheduler.dispose(); release?.();
    vi.useRealTimers();
  });
});
