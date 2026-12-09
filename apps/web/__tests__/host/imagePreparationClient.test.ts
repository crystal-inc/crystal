import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  startImagePreparation,
  type ImagePreparationModule,
  type ImagePreparationWorker,
} from '../../src/host/image-preparation/imagePreparationClient';
import type {
  ImagePreparationReply,
  ImagePreparationRequest,
} from '../../src/host/image-preparation/imagePreparationProtocol';

const WORDS = 16;

/**
 * A canvas module holding encoded bytes in its heap, with render-core's
 * `raster_prep_*` hand-over: jobs and retirements queued by the test, results
 * recorded as the module would receive them.
 */
function fakeModule() {
  const heap = new Uint8Array(1 << 16);
  let top = 1024;
  let answer: { ticket: number; pointer: number; length: number } | null = null;
  const jobs: number[] = [];
  const retired: number[] = [];
  const completed: { ticket: number; bytes: number[] | null }[] = [];
  let enabled = false;
  let takenJobs = 0;
  let takenRetired = 0;
  const malloc = (size: number) => {
    const at = top;
    top += (size + 7) & ~7;
    return at;
  };
  const module: ImagePreparationModule = {
    get HEAPU8() {
      return heap;
    },
    _raster_prep_enable_remote(on) {
      enabled = on !== 0;
    },
    _raster_prep_job_words: () => WORDS,
    _raster_prep_take_jobs() {
      const at = malloc(jobs.length * 4);
      new Uint32Array(heap.buffer, at, jobs.length).set(jobs);
      takenJobs = jobs.splice(0).length;
      return at;
    },
    _raster_prep_jobs_len: () => takenJobs,
    _raster_prep_take_retired() {
      const at = malloc(retired.length * 4);
      new Uint32Array(heap.buffer, at, retired.length).set(retired);
      takenRetired = retired.splice(0).length;
      return at;
    },
    _raster_prep_retired_len: () => takenRetired,
    _raster_prep_answer_buffer(ticket, length) {
      answer = { ticket, pointer: malloc(length), length };
      return answer.pointer;
    },
    _raster_prep_complete(ticket) {
      const given = answer?.ticket === ticket ? answer : null;
      answer = null;
      completed.push({
        ticket,
        bytes: given
          ? [...heap.slice(given.pointer, given.pointer + given.length)]
          : null,
      });
    },
  };

  /** Queue a job for `serial` whose encoded bytes sit in the heap. */
  const job = (ticket: number, serial: number, bytes: number[]) => {
    const pointer = malloc(bytes.length);
    heap.set(bytes, pointer);
    const record = new Array<number>(WORDS).fill(0);
    record[0] = ticket;
    record[2] = serial;
    record[4] = pointer;
    record[5] = bytes.length;
    jobs.push(...record);
  };
  return {
    module,
    job,
    retire: (serial: number) => retired.push(serial, 0),
    completed,
    isEnabled: () => enabled,
  };
}

/** Every worker the client creates; the last one is the live one. */
function fakeWorkers() {
  const all: {
    worker: ImagePreparationWorker;
    posted: ImagePreparationRequest[];
    terminated: boolean;
  }[] = [];
  const last = () => all[all.length - 1]!;
  return {
    create: () => {
      const entry = {
        posted: [] as ImagePreparationRequest[],
        terminated: false,
        worker: null as unknown as ImagePreparationWorker,
      };
      entry.worker = {
        onmessage: null,
        onerror: null,
        postMessage: (message) => entry.posted.push(message),
        terminate: () => {
          entry.terminated = true;
        },
      };
      all.push(entry);
      return entry.worker;
    },
    created: () => all.length,
    terminated: (index: number) => all[index]!.terminated,
    posted: () => last().posted,
    reply: (message: ImagePreparationReply) =>
      last().worker.onmessage?.({ data: message } as MessageEvent),
    fail: () => last().worker.onerror?.({} as ErrorEvent),
    runs: () =>
      last().posted.filter(
        (
          message,
        ): message is Extract<ImagePreparationRequest, { type: 'run' }> =>
          message.type === 'run',
      ),
  };
}

const answer = (ticket: number, bytes: number[] | null) =>
  ({
    type: 'answer',
    ticket,
    result: bytes ? new Uint8Array(bytes).buffer : null,
  }) as const;

/** Start a client whose first worker's module is running. */
const start = (
  canvas: ReturnType<typeof fakeModule>,
  workers: ReturnType<typeof fakeWorkers>,
) => {
  const client = startImagePreparation(canvas.module, workers.create);
  workers.reply({ type: 'ready' });
  return client;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('image preparation on a worker', () => {
  it('keeps trying to create a worker, and fails a settle meanwhile', async () => {
    const canvas = fakeModule();
    let attempts = 0;
    const client = startImagePreparation(canvas.module, () => {
      attempts += 1;
      throw new Error('no worker');
    });
    expect(canvas.isEnabled()).toBe(true);
    canvas.job(1, 7, [1]);
    client.pump();
    const idle = client.whenIdle();
    vi.advanceTimersByTime(1000);
    await expect(idle).resolves.toBe(false);
    expect(attempts).toBe(2);
    expect(client.busy).toBe(true);
    client.dispose();
  });

  it('tells the worker to forget only the registrations it holds', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = start(canvas, workers);
    canvas.retire(3);
    client.pump();
    expect(workers.posted()).toEqual([]);
  });

  it('sends a registration’s bytes once and copies each answer into the module', async () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = start(canvas, workers);
    expect(canvas.isEnabled()).toBe(true);

    canvas.job(1, 7, [1, 2, 3]);
    canvas.job(2, 7, [1, 2, 3]);
    client.pump();
    const [first, second] = workers.runs();
    expect([...new Uint8Array(first!.bytes!)]).toEqual([1, 2, 3]);
    expect(second!.bytes).toBeNull();
    expect(second!.record[0]).toBe(2);

    expect(client.busy).toBe(true);
    let idle: boolean | null = null;
    void client.whenIdle().then((answered) => (idle = answered));
    workers.reply(answer(1, [9, 8]));
    await Promise.resolve();
    expect(idle).toBeNull();
    workers.reply(answer(2, null));
    await Promise.resolve();
    expect(idle).toBe(true);
    expect(client.busy).toBe(false);
    expect(canvas.completed).toEqual([
      { ticket: 1, bytes: [9, 8] },
      { ticket: 2, bytes: null },
    ]);
  });

  it('lets the worker forget a registration that is gone, then sends its bytes again', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = start(canvas, workers);
    canvas.job(1, 7, [5]);
    client.pump();
    canvas.retire(7);
    client.pump();
    expect(workers.posted()[1]).toEqual({
      type: 'forget',
      serialLow: 7,
      serialHigh: 0,
    });
    canvas.job(2, 7, [5]);
    client.pump();
    expect(workers.runs()[1]!.bytes).not.toBeNull();
  });

  it.each([
    [
      'says it broke on a job',
      (w: ReturnType<typeof fakeWorkers>) =>
        w.reply({ type: 'broken', ticket: 2 }),
    ],
    ['stops with an error', (w: ReturnType<typeof fakeWorkers>) => w.fail()],
  ])(
    'replaces a worker that %s and posts every job it owed, with its bytes',
    (_, breakIt) => {
      const canvas = fakeModule();
      const workers = fakeWorkers();
      const client = start(canvas, workers);
      canvas.job(1, 7, [1]);
      canvas.job(2, 8, [2]);
      canvas.job(3, 8, [2]);
      client.pump();
      workers.reply(answer(1, [4]));

      breakIt(workers);
      expect(workers.terminated(0)).toBe(true);
      // Handed over while the replacement starts: posted with the others.
      canvas.job(4, 9, [3]);
      client.pump();
      vi.runAllTimers();

      expect(workers.created()).toBe(2);
      expect(canvas.isEnabled()).toBe(true);
      const runs = workers.runs();
      expect(runs.map((run) => run.record[0])).toEqual([2, 3, 4]);
      expect(runs.map((run) => run.bytes && [...new Uint8Array(run.bytes)])).toEqual([
        [2],
        null,
        [3],
      ]);
      workers.reply(answer(2, [5]));
      expect(canvas.completed.map((done) => done.ticket)).toEqual([1, 2]);
    },
  );

  it('answers a job that stopped two workers with nothing, and goes on with the rest', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = start(canvas, workers);
    canvas.job(1, 7, [1]);
    canvas.job(2, 8, [2]);
    client.pump();
    workers.reply({ type: 'broken', ticket: 1 });
    vi.runAllTimers();
    expect(canvas.completed).toEqual([]);
    workers.reply({ type: 'broken', ticket: 1 });
    expect(canvas.completed).toEqual([{ ticket: 1, bytes: null }]);
    vi.runAllTimers();
    expect(workers.created()).toBe(3);
    expect(workers.runs().map((run) => run.record[0])).toEqual([2]);
    workers.reply(answer(2, [6]));
    expect(client.busy).toBe(false);
  });

  it('starts a worker that failed to start again, waiting longer each time', async () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = startImagePreparation(canvas.module, workers.create);
    canvas.job(1, 7, [1]);
    client.pump();
    const settle = client.whenIdle();
    workers.reply({ type: 'broken' });
    await expect(settle).resolves.toBe(false);
    vi.advanceTimersByTime(999);
    expect(workers.created()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(workers.created()).toBe(2);
    workers.fail();
    vi.advanceTimersByTime(1999);
    expect(workers.created()).toBe(2);
    vi.advanceTimersByTime(1);
    expect(workers.created()).toBe(3);
    // A start failure never fails the job it could not run.
    expect(canvas.completed).toEqual([]);
    workers.reply({ type: 'ready' });
    workers.reply(answer(1, [7]));
    expect(client.busy).toBe(false);
  });

  it('blames the oldest job it owes on a ready worker that stops without naming one', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = start(canvas, workers);
    canvas.job(1, 7, [1]);
    canvas.job(2, 8, [2]);
    client.pump();
    workers.fail();
    vi.runAllTimers();
    workers.reply({ type: 'ready' });
    workers.fail();
    expect(canvas.completed).toEqual([{ ticket: 1, bytes: null }]);
    // Ready workers stopping on a job never wait to be replaced.
    vi.advanceTimersByTime(0);
    expect(workers.created()).toBe(3);
    expect(workers.runs().map((run) => run.record[0])).toEqual([2]);
    expect(client.busy).toBe(true);
  });

  it('stops handing over, releases a settle and ignores late answers once disposed', async () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = start(canvas, workers);
    canvas.job(1, 7, [1]);
    client.pump();
    const idle = client.whenIdle();
    client.dispose();
    await expect(idle).resolves.toBe(false);
    expect(canvas.isEnabled()).toBe(false);
    expect(workers.terminated(0)).toBe(true);
    workers.reply(answer(1, [4]));
    expect(canvas.completed).toEqual([]);
  });
});
