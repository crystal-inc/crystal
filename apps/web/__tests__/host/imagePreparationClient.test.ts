import { describe, expect, it } from 'vitest';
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
 * and abandoned tickets recorded as the module would receive them.
 */
function fakeModule() {
  const heap = new Uint8Array(1 << 16);
  let top = 1024;
  let failAllocations = false;
  const jobs: number[] = [];
  const retired: number[] = [];
  const completed: { ticket: number; bytes: number[] | null }[] = [];
  const abandoned: number[] = [];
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
    _malloc: (size) => (failAllocations ? 0 : malloc(size)),
    _free() {},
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
    _raster_prep_complete(ticket, pointer, length) {
      completed.push({
        ticket,
        bytes:
          pointer === 0 ? null : [...heap.slice(pointer, pointer + length)],
      });
    },
    _raster_prep_abandon: (ticket) => abandoned.push(ticket),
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
    abandoned,
    isEnabled: () => enabled,
    failAllocations: () => {
      failAllocations = true;
    },
  };
}

function fakeWorker() {
  const posted: ImagePreparationRequest[] = [];
  let terminated = false;
  const worker: ImagePreparationWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (message) => posted.push(message),
    terminate: () => {
      terminated = true;
    },
  };
  let created = 0;
  return {
    posted,
    create: () => {
      created += 1;
      return worker;
    },
    created: () => created,
    terminated: () => terminated,
    reply: (message: ImagePreparationReply) =>
      worker.onmessage?.({ data: message } as MessageEvent),
    fail: () => worker.onerror?.({} as ErrorEvent),
    runs: () =>
      posted.filter(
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

const start = (
  canvas: ReturnType<typeof fakeModule>,
  worker: ReturnType<typeof fakeWorker>,
) => startImagePreparation(canvas.module, worker.create)!;

describe('image preparation on a worker', () => {
  it('leaves preparation inline when no worker can be created', () => {
    const canvas = fakeModule();
    const client = startImagePreparation(canvas.module, () => {
      throw new Error('no module workers');
    });
    expect(client).toBeNull();
    expect(canvas.isEnabled()).toBe(false);
  });

  it('tells the worker to forget only the registrations it holds', () => {
    const canvas = fakeModule();
    const worker = fakeWorker();
    const client = start(canvas, worker);
    canvas.retire(3);
    client.pump();
    expect(worker.posted).toEqual([]);
  });

  it('sends a registration’s bytes once and copies each answer into the module', () => {
    const canvas = fakeModule();
    const worker = fakeWorker();
    const client = start(canvas, worker);
    expect(canvas.isEnabled()).toBe(true);

    canvas.job(1, 7, [1, 2, 3]);
    canvas.job(2, 7, [1, 2, 3]);
    client.pump();
    const [first, second] = worker.runs();
    expect([...new Uint8Array(first!.bytes!)]).toEqual([1, 2, 3]);
    expect(second!.bytes).toBeNull();
    expect(second!.record[0]).toBe(2);

    worker.reply(answer(1, [9, 8]));
    worker.reply(answer(2, null));
    expect(canvas.completed).toEqual([
      { ticket: 1, bytes: [9, 8] },
      { ticket: 2, bytes: null },
    ]);
  });

  it('lets the worker forget a registration that is gone, then sends its bytes again', () => {
    const canvas = fakeModule();
    const worker = fakeWorker();
    const client = start(canvas, worker);
    canvas.job(1, 7, [5]);
    client.pump();
    canvas.retire(7);
    client.pump();
    expect(worker.posted[1]).toEqual({
      type: 'forget',
      serialLow: 7,
      serialHigh: 0,
    });
    canvas.job(2, 7, [5]);
    client.pump();
    expect(worker.runs()[1]!.bytes).not.toBeNull();
  });

  it.each([
    [
      'says it is broken',
      (w: ReturnType<typeof fakeWorker>) => w.reply({ type: 'broken' }),
    ],
    ['fails to load', (w: ReturnType<typeof fakeWorker>) => w.fail()],
  ])(
    'gives a worker that %s up and hands every job it owed back, once',
    (_, breakIt) => {
      const canvas = fakeModule();
      const worker = fakeWorker();
      const client = start(canvas, worker);
      canvas.job(1, 7, [1]);
      canvas.job(2, 8, [2]);
      client.pump();
      worker.reply(answer(1, [4]));
      // Handed over during the last frame, not yet posted.
      canvas.job(3, 9, [3]);

      expect(client.active).toBe(true);
      breakIt(worker);
      breakIt(worker);
      expect(client.active).toBe(false);
      expect(worker.terminated()).toBe(true);
      expect(worker.created()).toBe(1);
      expect(canvas.isEnabled()).toBe(false);
      expect(canvas.abandoned.sort()).toEqual([2, 3]);
      client.pump();
      expect(worker.runs()).toHaveLength(2);
    },
  );

  it('fails a job whose answer the module has no room for', () => {
    const canvas = fakeModule();
    const worker = fakeWorker();
    const client = start(canvas, worker);
    canvas.job(1, 7, [1]);
    client.pump();
    canvas.failAllocations();
    worker.reply(answer(1, [4, 4, 4]));
    expect(canvas.completed).toEqual([{ ticket: 1, bytes: null }]);
  });

  it('stops handing over and ignores late answers once disposed', () => {
    const canvas = fakeModule();
    const worker = fakeWorker();
    const client = start(canvas, worker);
    canvas.job(1, 7, [1]);
    client.pump();
    client.dispose();
    expect(canvas.isEnabled()).toBe(false);
    expect(worker.terminated()).toBe(true);
    worker.reply(answer(1, [4]));
    expect(canvas.completed).toEqual([]);
  });
});
