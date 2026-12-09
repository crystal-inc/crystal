import { describe, expect, it } from 'vitest';
import {
  startImagePreparation,
  type ImagePreparationModule,
  type ImagePreparationWorker,
} from '../../src/host/image-preparation/imagePreparationClient';
import type {
  ImagePreparationAnswer,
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
  const jobs: number[] = [];
  const retired: number[] = [];
  const completed: { ticket: number; bytes: number[] | null }[] = [];
  let enabled = false;
  let scratch = 0;
  const module: ImagePreparationModule = {
    get HEAPU8() {
      return heap;
    },
    _malloc(size) {
      const at = top;
      top += (size + 7) & ~7;
      return at;
    },
    _free() {},
    _raster_prep_enable_remote(on) {
      enabled = on !== 0;
    },
    _raster_prep_job_words: () => WORDS,
    _raster_prep_take_jobs() {
      scratch = module._malloc(jobs.length * 4);
      new Uint32Array(heap.buffer, scratch, jobs.length).set(jobs);
      takenJobs = jobs.splice(0).length;
      return scratch;
    },
    _raster_prep_jobs_len: () => takenJobs,
    _raster_prep_take_retired() {
      scratch = module._malloc(retired.length * 4);
      new Uint32Array(heap.buffer, scratch, retired.length).set(retired);
      takenRetired = retired.splice(0).length;
      return scratch;
    },
    _raster_prep_retired_len: () => takenRetired,
    _raster_prep_complete(ticket, pointer, length) {
      completed.push({
        ticket,
        bytes: pointer === 0 ? null : [...heap.slice(pointer, pointer + length)],
      });
    },
  };
  let takenJobs = 0;
  let takenRetired = 0;

  /** Queue a job for `serial` whose encoded bytes sit in the heap. */
  const job = (ticket: number, serial: number, bytes: number[]) => {
    const pointer = module._malloc(bytes.length);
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

function fakeWorkers() {
  const started: {
    worker: ImagePreparationWorker;
    posted: ImagePreparationRequest[];
    terminated: boolean;
  }[] = [];
  const create = (): ImagePreparationWorker => {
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
    started.push(entry);
    return entry.worker;
  };
  const answer = (index: number, message: ImagePreparationAnswer) =>
    started[index]!.worker.onmessage!({ data: message } as MessageEvent);
  return { started, create, answer };
}

const runs = (posted: ImagePreparationRequest[]) =>
  posted.filter(
    (message): message is Extract<ImagePreparationRequest, { type: 'run' }> =>
      message.type === 'run',
  );

describe('image preparation on a worker', () => {
  it('sends a registration’s bytes once and copies each answer into the module', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = startImagePreparation(canvas.module, workers.create);
    expect(canvas.isEnabled()).toBe(true);

    canvas.job(1, 7, [1, 2, 3]);
    canvas.job(2, 7, [1, 2, 3]);
    client.pump();
    const [first, second] = runs(workers.started[0]!.posted);
    expect([...new Uint8Array(first!.bytes!)]).toEqual([1, 2, 3]);
    expect(second!.bytes).toBeNull();
    expect(second!.record[0]).toBe(2);

    workers.answer(0, { ticket: 1, result: new Uint8Array([9, 8]).buffer });
    workers.answer(0, { ticket: 2, result: null });
    expect(canvas.completed).toEqual([
      { ticket: 1, bytes: [9, 8] },
      { ticket: 2, bytes: null },
    ]);
  });

  it('lets the worker forget a registration that is gone, then sends its bytes again', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = startImagePreparation(canvas.module, workers.create);
    canvas.job(1, 7, [5]);
    client.pump();
    canvas.retire(7);
    client.pump();
    expect(workers.started[0]!.posted[1]).toEqual({
      type: 'forget',
      serialLow: 7,
      serialHigh: 0,
    });
    canvas.job(2, 7, [5]);
    client.pump();
    expect(runs(workers.started[0]!.posted)[1]!.bytes).not.toBeNull();
  });

  it('posts every unanswered job to a replacement when the worker fails', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = startImagePreparation(canvas.module, workers.create);
    canvas.job(1, 7, [1]);
    canvas.job(2, 8, [2]);
    client.pump();
    workers.answer(0, { ticket: 1, result: new Uint8Array([4]).buffer });

    workers.started[0]!.worker.onerror!({} as ErrorEvent);
    expect(workers.started[0]!.terminated).toBe(true);
    const replayed = runs(workers.started[1]!.posted);
    expect(replayed.map((message) => message.ticket)).toEqual([2]);
    expect([...new Uint8Array(replayed[0]!.bytes!)]).toEqual([2]);
  });

  it('stops handing over and ignores late answers once disposed', () => {
    const canvas = fakeModule();
    const workers = fakeWorkers();
    const client = startImagePreparation(canvas.module, workers.create);
    canvas.job(1, 7, [1]);
    client.pump();
    client.dispose();
    expect(canvas.isEnabled()).toBe(false);
    expect(workers.started[0]!.terminated).toBe(true);
    workers.answer(0, { ticket: 1, result: new Uint8Array([4]).buffer });
    expect(canvas.completed).toEqual([]);
  });
});
