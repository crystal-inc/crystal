import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BackgroundTaskError,
  BackgroundWorkerCrashed,
  defineBackgroundTask,
} from '@/shared/background/backgroundTask';
import { BACKGROUND_TASKS } from '@/shared/background/backgroundTaskRegistry';
import {
  createBackgroundTaskRunner,
  runBackgroundTask,
} from '@/shared/background/runBackgroundTask';
import {
  startFakeBackgroundWorker,
  type FakeBackgroundWorker,
} from './_fakeBackgroundWorker';

const sum = defineBackgroundTask<
  { bytes: Uint8Array },
  { total: number; echo: Uint8Array }
>({
  name: 'test/sum',
  run: ({ bytes }) => ({
    output: { total: bytes.reduce((a, b) => a + b, 0), echo: bytes },
    transfer: [bytes.buffer],
  }),
});

const fail = defineBackgroundTask<null, never>({
  name: 'test/fail',
  run: () => {
    throw new RangeError('out of range');
  },
});

/** Answers only once released, to hold a run pending. */
const waiting: (() => void)[] = [];
const releaseAll = () => waiting.splice(0).forEach((resolve) => resolve());
const slow = defineBackgroundTask<null, string>({
  name: 'test/slow',
  run: () =>
    new Promise((resolve) => {
      waiting.push(() => resolve({ output: 'late' }));
    }),
});

/** Reads a whole document, as an import does. */
const readDocument = defineBackgroundTask<null, string>({
  name: 'test/read-document',
  readsWholeDocument: true,
  run: () => ({ output: 'read' }),
});

const tasks = [sum, fail, slow, readDocument] as never[];

function runner(idleMs = 1_000) {
  const workers: FakeBackgroundWorker[] = [];
  const instance = createBackgroundTaskRunner({
    start: () => {
      const worker = startFakeBackgroundWorker(tasks);
      workers.push(worker);
      return worker;
    },
    idleMs,
  });
  return { instance, workers };
}

afterEach(() => {
  releaseAll();
});

describe('background task runner', () => {
  it('runs a task in the worker, moving buffers both ways', async () => {
    const { instance, workers } = runner();
    const bytes = new Uint8Array([1, 2, 3]);
    const result = await instance.run(
      sum,
      { bytes },
      { transfer: [bytes.buffer] },
    );
    expect(result.total).toBe(6);
    expect([...result.echo]).toEqual([1, 2, 3]);
    // Moved to the worker, not copied.
    expect(bytes.byteLength).toBe(0);
    expect(workers).toHaveLength(1);
    instance.dispose();
  });

  it('waits for the worker to be ready before posting (nothing is dropped)', async () => {
    const { instance } = runner();
    const answers = await Promise.all([
      instance.run(sum, { bytes: new Uint8Array([1]) }),
      instance.run(sum, { bytes: new Uint8Array([2]) }),
    ]);
    expect(answers.map((a) => a.total)).toEqual([1, 2]);
    instance.dispose();
  });

  it('rejects with the task error, and for an unknown task', async () => {
    const { instance } = runner();
    const error = await instance.run(fail, null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackgroundTaskError);
    expect(error).toMatchObject({
      message: 'out of range',
      causeName: 'RangeError',
    });
    const unknown = defineBackgroundTask<null, null>({
      name: 'test/unknown',
      run: () => ({ output: null }),
    });
    await expect(instance.run(unknown, null)).rejects.toThrow(
      'Unknown background task "test/unknown"',
    );
    instance.dispose();
  });

  it('rejects every pending run when the worker crashes, then starts afresh', async () => {
    const { instance, workers } = runner();
    const first = instance.run(slow, null);
    const second = instance.run(slow, null);
    await vi.waitFor(() => expect(workers[0]!.received).toHaveLength(2));
    workers[0]!.crash();
    await expect(first).rejects.toBeInstanceOf(BackgroundWorkerCrashed);
    await expect(second).rejects.toBeInstanceOf(BackgroundWorkerCrashed);
    expect(workers[0]!.terminated).toBe(true);
    const next = await instance.run(sum, { bytes: new Uint8Array([5]) });
    expect(next.total).toBe(5);
    expect(workers).toHaveLength(2);
    instance.dispose();
  });

  it('rejects a worker that cannot start', async () => {
    const instance = createBackgroundTaskRunner({
      start: () => {
        throw new Error('no workers here');
      },
    });
    await expect(
      instance.run(sum, { bytes: new Uint8Array() }),
    ).rejects.toThrow('no workers here');
  });

  it('a cancelled run rejects at once; the last one stops the worker', async () => {
    const { instance, workers } = runner();
    const controller = new AbortController();
    const run = instance.run(slow, null, { signal: controller.signal });
    await vi.waitFor(() => expect(workers[0]!.received).toHaveLength(1));
    controller.abort(new Error('user left'));
    await expect(run).rejects.toThrow('user left');
    expect(workers[0]!.terminated).toBe(true);
  });

  it('cancels one of several runs in the worker, keeping the others', async () => {
    const { instance, workers } = runner();
    const controller = new AbortController();
    const kept = instance.run(slow, null);
    const cancelled = instance.run(slow, null, { signal: controller.signal });
    await vi.waitFor(() => expect(workers[0]!.received).toHaveLength(2));
    controller.abort(new Error('gone'));
    await expect(cancelled).rejects.toThrow('gone');
    await vi.waitFor(() =>
      expect(workers[0]!.received.at(-1)).toEqual({ type: 'cancel', id: 2 }),
    );
    expect(workers[0]!.terminated).toBe(false);
    releaseAll();
    expect(await kept).toBe('late');
    instance.dispose();
  });

  it('rejects only a run whose input cannot be posted, before the worker is ready', async () => {
    const { instance, workers } = runner();
    const bad = instance.run(sum, { bytes: () => {} } as never);
    const good = instance.run(sum, { bytes: new Uint8Array([4]) });
    await expect(bad).rejects.toMatchObject({ name: 'DataCloneError' });
    expect((await good).total).toBe(4);
    expect(workers[0]!.terminated).toBe(false);
    instance.dispose();
  });

  it('rejects only a run whose input cannot be posted, keeping the others and the worker', async () => {
    const { instance, workers } = runner();
    await instance.run(sum, { bytes: new Uint8Array([1]) });
    const kept = instance.run(slow, null);
    const bad = instance.run(sum, { bytes: () => {} } as never);
    await expect(bad).rejects.toMatchObject({ name: 'DataCloneError' });
    expect(workers[0]!.terminated).toBe(false);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    releaseAll();
    expect(await kept).toBe('late');
    instance.dispose();
  });

  it('stops an idle worker after the idle time', async () => {
    const { instance, workers } = runner(20);
    await instance.run(sum, { bytes: new Uint8Array([1]) });
    expect(workers[0]!.terminated).toBe(false);
    await vi.waitFor(() => expect(workers[0]!.terminated).toBe(true));
    await instance.run(sum, { bytes: new Uint8Array([1]) });
    expect(workers).toHaveLength(2);
    instance.dispose();
  });

  it('stops the worker at once after a task that reads a whole document', async () => {
    const { instance, workers } = runner(60_000);
    const other = instance.run(slow, null);
    await expect(instance.run(readDocument, null)).resolves.toBe('read');
    // Another run still needs it.
    expect(workers[0]!.terminated).toBe(false);
    releaseAll();
    await expect(other).resolves.toBe('late');
    expect(workers[0]!.terminated).toBe(true);

    await instance.run(sum, { bytes: new Uint8Array([1]) });
    expect(workers).toHaveLength(2);
    expect(workers[1]!.terminated).toBe(false);
    instance.dispose();
  });

  it('stops the worker after the other runs when the one reading a whole document was cancelled', async () => {
    const { instance, workers } = runner(60_000);
    const other = instance.run(slow, null);
    const controller = new AbortController();
    const cancelled = instance.run(readDocument, null, {
      signal: controller.signal,
    });
    controller.abort(new Error('gone'));
    await expect(cancelled).rejects.toThrow('gone');
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    releaseAll();
    await expect(other).resolves.toBe('late');
    expect(workers[0]!.terminated).toBe(true);
    instance.dispose();
  });

  it('prepares the worker ahead of a run, which then reuses it', async () => {
    const { instance, workers } = runner();
    instance.prepare();
    expect(workers).toHaveLength(1);
    const result = await instance.run(sum, { bytes: new Uint8Array([2, 3]) });
    expect(result.total).toBe(5);
    expect(workers).toHaveLength(1);
    instance.dispose();
  });

  it('stops a prepared worker that no run used, after the idle time', async () => {
    const { instance, workers } = runner(20);
    instance.prepare();
    await vi.waitFor(() => expect(workers[0]!.terminated).toBe(true));
    instance.dispose();
  });

  it('runs on the calling thread where there is no Worker', async () => {
    expect(typeof Worker).toBe('undefined');
    const result = await runBackgroundTask(sum, { bytes: new Uint8Array([4]) });
    expect(result.total).toBe(4);
  });

  it('registers each task once under a unique name', () => {
    const names = BACKGROUND_TASKS.map((task) => task.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
