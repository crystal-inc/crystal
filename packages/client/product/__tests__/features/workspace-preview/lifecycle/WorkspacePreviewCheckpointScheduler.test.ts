import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspacePreviewCheckpointScheduler } from '@/features/workspace-preview/lifecycle/WorkspacePreviewCheckpointScheduler';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewGenerationResult,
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
  it('captures only after observing settles, restarts the idle window, and honors a durable retry deadline', async () => {
    vi.useFakeTimers();
    const f = fixture();
    vi.mocked(f.generator.generateSnapshot)
      .mockResolvedValueOnce({ status: 'retry', retryAt: 80_000 })
      .mockResolvedValueOnce({ status: 'committed' });

    f.edit('r1');
    f.edit('r2');
    await settle();
    // Serializing the document during this per-keystroke path is not a cheap observation.
    expect(f.captureCheckpoint).not.toHaveBeenCalled();
    f.advance(10_000);
    f.edit('r3');
    f.advance(19_999);
    await settle();
    expect(f.captureCheckpoint).not.toHaveBeenCalled();
    expect(f.generator.generateSnapshot).not.toHaveBeenCalled();
    f.advance(1);
    await settle();
    expect(f.captureCheckpoint).toHaveBeenCalledOnce();
    expect(f.generator.generateSnapshot).toHaveBeenCalledExactlyOnceWith(
      checkpointFor('r3'),
    );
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

// These contracts use only the supported scheduler/capture/generator methods.
// Ownership must be acquired before a synchronous callback can throw or reenter.
function ownershipFixture() {
  vi.useFakeTimers();
  const f = fixture();
  return {
    ...f,
    capture: f.captureCheckpoint,
    generate: vi.mocked(f.generator.generateSnapshot),
  };
}
async function settleCapture(): Promise<void> {
  for (let n = 0; n < 8; n++) await Promise.resolve();
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('capture ownership before calling the synchronous checkpoint owner', () => {
  it('recovers on a future observation after the checkpoint throws before any await', async () => {
    const f = ownershipFixture();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.capture.mockImplementationOnce(() => {
      throw new Error('checkpoint-failed');
    });
    f.edit('r1');
    f.advance(20_000);
    await settleCapture();
    expect(f.capture).toHaveBeenCalledOnce();
    expect(f.generate).not.toHaveBeenCalled();
    f.edit('r2');
    f.advance(20_000);
    await settleCapture();
    expect(f.capture).toHaveBeenCalledTimes(2);
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.generate.mock.calls[0]?.[0].snapshot.revision).toBe('r2');
    f.scheduler.dispose();
  });

  it('can force a fresh checkpoint after a failed synchronous forced capture', async () => {
    const f = ownershipFixture();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.capture.mockImplementationOnce(() => {
      throw new Error('checkpoint-failed');
    });
    f.edit('r1');
    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    await settleCapture();
    expect(f.generate).not.toHaveBeenCalled();
    await expect(f.scheduler.flushBestEffort()).resolves.toBeUndefined();
    await settleCapture();
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.generate.mock.calls[0]?.[1]).toEqual({ bypassMinInterval: true });
    f.scheduler.dispose();
  });

  it('releases the owner when generateSnapshot throws synchronously instead of returning a promise', async () => {
    const f = ownershipFixture();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.generate.mockImplementationOnce(() => {
      throw new Error('generator-failed');
    });
    f.edit('r1');
    f.advance(20_000);
    await settleCapture();
    f.edit('r2');
    f.advance(20_000);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]?.[0].snapshot.revision).toBe('r2');
    f.scheduler.dispose();
  });

  it('clears a forced follow-up that fails before await, then accepts later work', async () => {
    const f = ownershipFixture();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let finish: (() => void) | undefined;
    f.generate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ status: 'committed' });
        }),
    );
    f.generate.mockImplementationOnce(() => {
      throw new Error('forced-generator-failed');
    });
    f.edit('r1');
    f.advance(20_000);
    await settleCapture();
    f.edit('r2');
    await f.scheduler.flushBestEffort();
    expect(f.generate).toHaveBeenCalledOnce();
    finish?.();
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]?.[1]).toEqual({ bypassMinInterval: true });
    f.edit('r3');
    f.advance(20_000);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(3);
    expect(f.generate.mock.calls[2]?.[0].snapshot.revision).toBe('r3');
    f.scheduler.dispose();
  });

  it('does not overlap capture when checkpoint creation reenters the timer path', async () => {
    const f = ownershipFixture();
    let finish: (() => void) | undefined;
    f.generate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ status: 'committed' });
        }),
    );
    f.capture.mockImplementationOnce(() => {
      f.edit('r2');
      f.advance(20_000);
      return checkpointFor('r1');
    });
    f.edit('r1');
    f.advance(20_000);
    expect(f.capture).toHaveBeenCalledOnce();
    expect(f.generate).toHaveBeenCalledOnce();
    finish?.();
    await settleCapture();
    f.advance(0);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]?.[0].snapshot.revision).toBe('r2');
    f.scheduler.dispose();
  });

  it('keeps one in-flight owner when forced checkpoint creation fails, then follows a changed document', async () => {
    const f = ownershipFixture();
    let finish: (() => void) | undefined;
    f.generate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ status: 'committed' });
        }),
    );
    f.edit('r1');
    f.advance(20_000);
    await settleCapture();
    f.edit('r2');
    f.capture.mockImplementationOnce(() => {
      throw new Error('final-checkpoint-failed');
    });
    await f.scheduler.flushBestEffort();
    expect(f.generate).toHaveBeenCalledOnce();
    finish?.();
    await settleCapture();
    f.advance(20_000);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]?.[0].snapshot.revision).toBe('r2');
    f.scheduler.dispose();
  });

  it('preserves forced follow-up after disposal and does not acquire again on its retry result', async () => {
    const f = ownershipFixture();
    let finish: (() => void) | undefined;
    f.generate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ status: 'committed' });
        }),
    );
    f.generate.mockResolvedValueOnce({ status: 'retry', retryAt: 100_000 });
    f.edit('r1');
    f.advance(20_000);
    await settleCapture();
    f.edit('r2');
    await f.scheduler.flushBestEffort();
    f.scheduler.dispose();
    finish?.();
    await settleCapture();
    f.advance(200_000);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]?.[0].snapshot.revision).toBe('r2');
    expect(f.generate.mock.calls[1]?.[1]).toEqual({ bypassMinInterval: true });
  });
});

describe('capture ownership scheduling compatibility', () => {
  it('reacquires after synchronous failure when visibility allows the pending document', async () => {
    const f = ownershipFixture();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.capture.mockImplementationOnce(() => {
      throw new Error('checkpoint-failed');
    });
    f.edit('r1');
    f.advance(20_000);
    await settleCapture();
    expect(f.capture).toHaveBeenCalledOnce();
    f.scheduler.setCaptureAllowed(false);
    f.edit('r2');
    f.advance(20_000);
    await settleCapture();
    expect(f.generate).not.toHaveBeenCalled();
    f.scheduler.setCaptureAllowed(true);
    f.advance(0);
    await settleCapture();
    expect(f.capture).toHaveBeenCalledTimes(2);
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.generate.mock.calls[0]?.[0]).toEqual(checkpointFor('r2'));
    f.scheduler.dispose();
  });

  it('keeps the idle deadline after an asynchronous generation rejection', async () => {
    const f = ownershipFixture();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let reject!: (error: Error) => void;
    f.generate.mockImplementationOnce(
      () =>
        new Promise<WorkspacePreviewGenerationResult>((_resolve, fail) => {
          reject = fail;
        }),
    );
    f.edit('r1');
    f.advance(20_000);
    f.edit('r2');
    reject(new Error('render-failed'));
    await settleCapture();
    expect(log).toHaveBeenCalledOnce();
    expect(f.generate).toHaveBeenCalledOnce();
    f.advance(19_999);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledOnce();
    f.advance(1);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]?.[0]).toEqual(checkpointFor('r2'));
    f.scheduler.dispose();
  });

  it('keeps the last accepted final checkpoint when a newer final capture fails', async () => {
    const f = ownershipFixture();
    let finish!: (result: WorkspacePreviewGenerationResult) => void;
    f.generate.mockImplementationOnce(
      () =>
        new Promise<WorkspacePreviewGenerationResult>((resolve) => {
          finish = resolve;
        }),
    );
    f.edit('r1');
    f.advance(20_000);
    f.edit('r2');
    await f.scheduler.flushBestEffort();
    f.edit('r3');
    f.capture.mockImplementationOnce(() => {
      throw new Error('teardown-unreadable');
    });
    await f.scheduler.flushBestEffort();
    f.scheduler.dispose();
    finish({ status: 'committed' });
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]).toEqual([
      checkpointFor('r2'),
      { bypassMinInterval: true },
    ]);
    f.edit('r4');
    await f.scheduler.flushBestEffort();
    f.advance(200_000);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
  });

  it('keeps a durable retry deadline across hidden and visible states', async () => {
    const f = ownershipFixture();
    f.scheduler.setCaptureAllowed(false);
    f.generate.mockResolvedValueOnce({ status: 'retry', retryAt: 100_000 });
    f.edit('r1');
    f.advance(60_000);
    expect(f.capture).not.toHaveBeenCalled();
    await f.scheduler.flushBestEffort();
    await settleCapture();
    expect(f.generate).toHaveBeenCalledOnce();
    f.scheduler.setCaptureAllowed(true);
    f.advance(39_999);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledOnce();
    f.advance(1);
    await settleCapture();
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(f.generate.mock.calls[1]).toEqual([checkpointFor('r1')]);
    f.scheduler.dispose();
  });
});

it('releases the closed document while the final card is waiting for storage', async () => {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  let finish!: (value: WorkspacePreviewGenerationResult) => void;
  const waiting = new Promise<WorkspacePreviewGenerationResult>((resolve) => {
    finish = resolve;
  });
  const generator = {
    generateSnapshot: vi.fn(() => waiting),
    repair: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  function leave() {
    const document = { revision: 'r1' };
    const scheduler = new WorkspacePreviewCheckpointScheduler({
      generator,
      captureCheckpoint: () => checkpointFor(document.revision),
    });
    scheduler.documentChanged(document.revision);
    void scheduler.flushBestEffort();
    scheduler.dispose();
    return new WeakRef(document);
  }
  const closed = leave();
  try {
    expect(generator.generateSnapshot).toHaveBeenCalledWith(
      checkpointFor('r1'),
      { bypassMinInterval: true },
    );
    for (let i = 0; i < 4 && closed.deref(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      collect();
    }
    expect(closed.deref()).toBeUndefined();
  } finally {
    finish({ status: 'committed' });
    await settleCapture();
  }
});
