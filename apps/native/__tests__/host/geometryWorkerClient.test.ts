// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import {
  createGeometryWorkerClient,
  UNLEASED_IDLE_MS,
  type GeometryWorkerPort,
} from '../../src/host/agent-geometry/geometryWorkerClient';
import type {
  GeometryWorkerCommand,
  GeometryWorkerReply,
} from '../../src/host/agent-geometry/geometryWorkerProtocol';
import type { NativeGeometryFontPacket } from '../../src/host/render-core/nativeGeometryFonts';
import type { LocalGeometryRequest } from '@repo/product/isolated-geometry';

class Port implements GeometryWorkerPort {
  onmessage: GeometryWorkerPort['onmessage'] = null;
  onmessageerror: GeometryWorkerPort['onmessageerror'] = null;
  onerror: GeometryWorkerPort['onerror'] = null;
  postMessage = vi.fn<(command: GeometryWorkerCommand) => void>();
  terminate = vi.fn();
  reply(data: GeometryWorkerReply) {
    return this.onmessage?.(new MessageEvent('message', { data }));
  }
  sent(type: GeometryWorkerCommand['type']) {
    return this.postMessage.mock.calls
      .map(([command]) => command)
      .filter((command) => command.type === type);
  }
}
const request: LocalGeometryRequest = {
  op: 'geometry',
  crystal: '',
  documentId: 'file',
  rootIds: [],
};
const result = {
  op: 'geometry' as const,
  boxes: [],
  textExtents: [],
  substitutedFontIds: [],
  diagnostics: [],
};
const provider = {
  internFont: () => 0,
  measureText(): never {
    throw new Error('Unexpected main-thread measurement');
  },
};
const load = async () => ({ faces: [], missing: [] });
const cursor = { source: 1, revision: 1, sceneHashes: [] };
const packet: NativeGeometryFontPacket = {
  cursor,
  fromRevision: 0,
  installations: [],
  fontIds: new Map(),
  faces: [],
  missing: [],
};
afterEach(() => vi.useRealTimers());

function client(capture = vi.fn(async () => packet), idleMs?: number) {
  const ports: Port[] = [];
  const retired = vi.fn();
  const measure = createGeometryWorkerClient(
    () => {
      const port = new Port();
      ports.push(port);
      return port;
    },
    capture,
    idleMs,
    retired,
  );
  return { measure, ports, capture, retired };
}

it('reuses one worker across documents and only acknowledged font state', async () => {
  const { measure, ports, capture } = client();
  const signal = new AbortController().signal;
  const first = measure(request, provider, load, signal);
  const second = measure(
    { ...request, documentId: 'other' },
    provider,
    load,
    signal,
  );
  const port = ports[0]!;
  expect(port.postMessage).not.toHaveBeenCalled();
  port.reply({ type: 'ready' });
  port.reply({ type: 'ready' });
  expect(port.sent('measure')).toHaveLength(1);
  await port.reply({ type: 'fonts-needed', id: 1, usages: [] });
  port.reply({ type: 'result', id: 1, result, cursor });
  expect(await first).toEqual(result);
  await port.reply({ type: 'fonts-needed', id: 2, usages: [] });
  expect(capture.mock.calls.map((call) => call[3])).toEqual([null, cursor]);
  port.reply({ type: 'result', id: 2, result, cursor });
  expect(await second).toEqual(result);
  expect(ports).toHaveLength(1);
  expect(port.terminate).not.toHaveBeenCalled();
});

it('keeps the worker warm through domain errors, withdrawn fonts and aborted requests', async () => {
  vi.useFakeTimers();
  const capture = vi.fn(async () => packet);
  const { measure, ports } = client(capture);
  const signal = new AbortController().signal;
  const tooLarge = measure(request, provider, load, signal);
  const port = ports[0]!;
  port.reply({ type: 'ready' });
  port.reply({
    type: 'error',
    id: 1,
    code: 'too-large',
    detail: 'scope limit',
    fatal: false,
    cursor,
  });
  await expect(tooLarge).rejects.toMatchObject({
    code: 'too-large',
    message: 'scope limit',
  });

  capture.mockResolvedValueOnce(null);
  const unreplicated = measure(request, provider, load, signal);
  await port.reply({ type: 'fonts-needed', id: 2, usages: [] });
  expect(await unreplicated).toBeNull();
  expect(port.sent('fonts').at(-1)).toEqual({
    type: 'fonts',
    id: 2,
    packet: null,
  });
  port.reply({
    type: 'error',
    id: 2,
    code: 'failed',
    detail: 'withdrawn',
    fatal: false,
    cursor,
  });

  const controller = new AbortController();
  const aborted = measure(request, provider, load, controller.signal);
  const waiting = measure(request, provider, load, signal);
  controller.abort();
  await expect(aborted).rejects.toBe(controller.signal.reason);
  expect(port.sent('cancel')).toEqual([{ type: 'cancel', id: 3 }]);
  // The queue waits for the worker to acknowledge the abandoned request.
  expect(port.sent('measure')).toHaveLength(3);
  port.reply({
    type: 'error',
    id: 3,
    code: 'failed',
    detail: 'aborted',
    fatal: false,
    cursor,
  });
  expect(port.sent('measure')).toHaveLength(4);
  port.reply({ type: 'result', id: 4, result, cursor });
  expect(await waiting).toEqual(result);
  expect(ports).toHaveLength(1);
  expect(port.terminate).not.toHaveBeenCalled();
});

it('retires only on transport failure or untrustworthy worker state', async () => {
  const { measure, ports } = client();
  const signal = new AbortController().signal;
  const broken = measure(request, provider, load, signal);
  ports[0]!.reply({ type: 'ready' });
  ports[0]!.onerror?.(new ErrorEvent('error', { message: 'crashed' }));
  await expect(broken).rejects.toThrow('crashed');
  expect(ports[0]!.terminate).toHaveBeenCalledOnce();

  const replay = measure(request, provider, load, signal);
  ports[1]!.reply({ type: 'ready' });
  ports[1]!.reply({
    type: 'error',
    id: 2,
    code: 'failed',
    detail: 'Native font replay is missing a registration.',
    fatal: true,
    cursor: null,
  });
  await expect(replay).rejects.toThrow('missing a registration');
  expect(ports[1]!.terminate).toHaveBeenCalledOnce();

  const next = measure(request, provider, load, signal);
  ports[2]!.reply({ type: 'ready' });
  ports[2]!.reply({ type: 'result', id: 3, result, cursor: null });
  expect(await next).toEqual(result);
});

it('holds the worker for a lease, prewarms its fonts and retires when the last lease ends', async () => {
  vi.useFakeTimers();
  const { measure, ports, capture } = client();
  const release = measure.retain(provider);
  const port = ports[0]!;
  port.reply({ type: 'ready' });
  await vi.waitFor(() => expect(port.sent('prime')).toHaveLength(1));
  expect(capture).toHaveBeenCalledWith(
    provider,
    [],
    { faces: [], missing: [] },
    null,
  );
  port.reply({ type: 'primed', id: 1, cursor });
  const signal = new AbortController().signal;
  const measured = measure(request, provider, load, signal);
  await port.reply({ type: 'fonts-needed', id: 2, usages: [] });
  expect(capture.mock.calls.at(-1)?.[3]).toEqual(cursor);
  port.reply({ type: 'result', id: 2, result, cursor });
  await measured;
  vi.advanceTimersByTime(UNLEASED_IDLE_MS * 2);
  expect(port.terminate).not.toHaveBeenCalled();
  release();
  release();
  expect(port.terminate).toHaveBeenCalledOnce();
});

it('releases an unleased worker, and the font state it replayed, after its idle period', async () => {
  vi.useFakeTimers();
  const { measure, ports, retired } = client(undefined, 1_000);
  const pending = measure(
    request,
    provider,
    load,
    new AbortController().signal,
  );
  ports[0]!.reply({ type: 'ready' });
  ports[0]!.reply({ type: 'result', id: 1, result, cursor: null });
  await pending;
  vi.advanceTimersByTime(999);
  expect(ports[0]!.terminate).not.toHaveBeenCalled();
  expect(retired).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(ports[0]!.terminate).toHaveBeenCalledOnce();
  expect(retired).toHaveBeenCalledOnce();
});

it('gives up on a worker that never reports ready and starts a fresh one next time', async () => {
  vi.useFakeTimers();
  const { measure, ports } = client();
  const silent = measure(request, provider, load, new AbortController().signal);
  const settled = expect(silent).rejects.toThrow('did not start');
  await vi.advanceTimersByTimeAsync(5_000);
  await settled;
  expect(ports[0]!.terminate).toHaveBeenCalledOnce();

  const next = measure(request, provider, load, new AbortController().signal);
  ports[1]!.reply({ type: 'ready' });
  await vi.advanceTimersByTimeAsync(0);
  ports[1]!.reply({ type: 'result', id: 2, result, cursor: null });
  expect(await next).toEqual(result);
});

it('reports a fatal worker error as the worker failing, so the caller can measure itself', async () => {
  const { measure, ports } = client();
  const pending = measure(
    request,
    provider,
    load,
    new AbortController().signal,
  );
  ports[0]!.reply({ type: 'ready' });
  await Promise.resolve();
  ports[0]!.reply({
    type: 'error',
    id: 1,
    code: 'failed',
    detail: 'Missing selected font bytes.',
    fatal: true,
    cursor: null,
  });
  const error = await pending.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).constructor.name).toBe('Error');
  expect((error as Error).message).toContain('Missing selected font bytes');
});

it('retires a worker that never releases a cancelled job, so later jobs run', async () => {
  vi.useFakeTimers();
  const { measure, ports } = client();
  const controller = new AbortController();
  const stuck = measure(request, provider, load, controller.signal);
  ports[0]!.reply({ type: 'ready' });
  await vi.advanceTimersByTimeAsync(0);
  controller.abort(new Error('caller gave up'));
  await expect(stuck).rejects.toThrow('caller gave up');
  const next = measure(request, provider, load, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(ports[0]!.terminate).toHaveBeenCalledOnce();
  ports[1]!.reply({ type: 'ready' });
  await vi.advanceTimersByTimeAsync(0);
  ports[1]!.reply({ type: 'result', id: 2, result, cursor: null });
  expect(await next).toEqual(result);
});
