import { describe, expect, it, vi } from 'vitest';
import { WorkspacePreviewCheckpointScheduler } from '@/features/workspace-preview/lifecycle/WorkspacePreviewCheckpointScheduler';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewGenerator,
} from '@/features/workspace-preview/generation/types';

const checkpointFor = (revision: string): WorkspacePreviewCheckpoint => ({
  snapshot: { workspaceId: 'workspace-1', update: new Uint8Array(), revision },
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
  let documentRevision = 'r1';
  const generator: WorkspacePreviewGenerator = {
    generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
    repair: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  const captureCheckpoint = vi.fn(() => checkpointFor(documentRevision));
  const scheduler = new WorkspacePreviewCheckpointScheduler({
    generator,
    captureCheckpoint,
    now: () => now,
    timers: { setTimeout, clearTimeout },
  });
  return {
    generator,
    scheduler,
    captureCheckpoint,
    /** Move the document the way a real edit does: revision first, then notify. */
    edit(revision: string) {
      documentRevision = revision;
      scheduler.documentChanged(revision);
    },
    advance: (ms: number) => {
      now += ms;
      vi.advanceTimersByTime(ms);
    },
  };
}

describe('WorkspacePreviewCheckpointScheduler', () => {
  it('never touches the document while observing, only when it captures', async () => {
    vi.useFakeTimers();
    const f = fixture();

    f.edit('r1');
    f.edit('r2');
    f.edit('r3');
    await settle();

    // Observation is the per-keystroke path: materializing the render payload
    // there is what made it cost the whole document.
    expect(f.captureCheckpoint).not.toHaveBeenCalled();

    f.advance(20_000);
    await settle();

    expect(f.captureCheckpoint).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('captures the document as it is at capture time, not as first observed', async () => {
    vi.useFakeTimers();
    const f = fixture();

    f.edit('r1');
    f.advance(10_000);
    f.edit('r2');
    f.advance(20_000);
    await settle();

    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();
    expect(f.generator.generateSnapshot).toHaveBeenCalledWith(
      checkpointFor('r2'),
    );
    vi.useRealTimers();
  });

  it('resets the idle window and reschedules an explicit durable retry deadline', async () => {
    vi.useFakeTimers();
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot)
      .mockResolvedValueOnce({ status: 'retry', retryAt: 80_000 })
      .mockResolvedValueOnce({ status: 'committed' });

    f.edit('r1');
    f.advance(10_000);
    f.edit('r2');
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

  it('never starts a second concurrent capture and re-runs one that raced an edit', async () => {
    vi.useFakeTimers();
    let release: (() => void) | undefined;
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 'committed' });
        }),
    );

    f.edit('r1');
    f.advance(20_000);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();

    f.edit('r2');
    f.advance(20_000);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();

    release?.();
    await settle();
    f.advance(20_000);
    await settle();

    // The bytes committed for `r1` are stale the moment `r2` lands mid-flight.
    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(2);
    expect(f.generator.generateSnapshot).toHaveBeenLastCalledWith(
      checkpointFor('r2'),
    );
    vi.useRealTimers();
  });

  it('holds capture while hidden and still flushes on teardown', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.scheduler.setCaptureAllowed(false);
    f.edit('r1');
    f.advance(60_000);
    await settle();
    expect(f.generator.generateSnapshot).not.toHaveBeenCalled();

    // `visibilitychange` → hidden fires BEFORE `pagehide`, so a teardown flush
    // that respected the visibility gate could never run.
    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();
    expect(f.generator.generateSnapshot).toHaveBeenCalledWith(
      checkpointFor('r1'),
      { bypassMinInterval: true },
    );

    f.scheduler.dispose();
    vi.useRealTimers();
  });

  it('queues the latest forced checkpoint behind an in-flight capture and outlives dispose', async () => {
    vi.useFakeTimers();
    let releaseFirst: (() => void) | undefined;
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = () => resolve({ status: 'committed' });
        }),
    );

    f.edit('r1');
    f.advance(20_000);
    await settle();
    f.edit('r2');

    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    f.scheduler.dispose();
    releaseFirst?.();
    await settle();

    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(2);
    expect(f.generator.generateSnapshot).toHaveBeenLastCalledWith(
      checkpointFor('r2'),
      { bypassMinInterval: true },
    );
    vi.useRealTimers();
  });

  it('never replays a final checkpoint after its lifecycle is disposed', async () => {
    vi.useFakeTimers();
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot).mockResolvedValueOnce({
      status: 'retry',
      retryAt: 45_000,
    });

    f.edit('r1');
    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    f.scheduler.dispose();
    await settle();

    f.advance(45_000);
    await settle();
    expect(f.generator.generateSnapshot).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('retries from the current document while its lifecycle is still active', async () => {
    vi.useFakeTimers();
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot)
      .mockResolvedValueOnce({ status: 'retry', retryAt: 45_000 })
      .mockResolvedValueOnce({ status: 'committed' });

    f.edit('r1');
    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    await settle();

    f.edit('r2');
    f.advance(20_000);
    await settle();

    expect(f.generator.generateSnapshot).toHaveBeenCalledTimes(2);
    expect(f.generator.generateSnapshot).toHaveBeenLastCalledWith(
      checkpointFor('r2'),
    );
    vi.useRealTimers();
  });

  it('ignores observations after dispose', async () => {
    vi.useFakeTimers();
    const f = fixture();

    f.scheduler.dispose();
    f.edit('r1');
    f.advance(60_000);
    await settle();

    expect(f.generator.generateSnapshot).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
