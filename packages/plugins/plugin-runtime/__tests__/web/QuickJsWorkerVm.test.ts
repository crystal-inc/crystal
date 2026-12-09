import { describe, expect, it, vi } from 'vitest';

import type { InstalledPluginArtifact } from '../../src/install/PluginArtifactStore';
import {
  QuickJsWorkerVm,
  type PluginWorker,
  type PluginWorkerFactory,
} from '../../src/web/QuickJsWorkerVm';

function artifact(): InstalledPluginArtifact {
  return {
    catalogVersion: 1,
    pluginId: 'dev.crystal.worker-test',
    version: '1.0.0',
    digest: 'a'.repeat(64),
    manifest: {
      manifestVersion: 1,
      id: 'dev.crystal.worker-test',
      name: 'Worker test',
      version: '1.0.0',
      dialect: 'universal',
      main: { path: 'main.js' },
      permissions: [],
    },
    packageBytes: new Uint8Array([1, 2, 3]),
    provenance: { kind: 'local-file', fileName: 'worker.crystal-plugin' },
    trust: { status: 'Unverified' },
  };
}

class FakeWorker implements PluginWorker {
  readonly posted: unknown[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(message: unknown): void {
    this.onmessage?.({ data: message } as MessageEvent<unknown>);
  }
}

describe('QuickJsWorkerVm', () => {
  it('starts only a dedicated module Worker with immutable validated modules', async () => {
    const worker = new FakeWorker();
    const factory: PluginWorkerFactory = vi.fn(() => worker);
    const start = new QuickJsWorkerVm({
      createWorker: factory,
      loadWasm: async () => new Uint8Array([0, 97, 115, 109]),
      loadProgram: async () => ({
        entryModule: 'main.js',
        modules: { 'main.js': 'export default 7;' },
      }),
    }).start({
      artifact: artifact(),
      sessionId: 'session-1',
      signal: new AbortController().signal,
      receive: vi.fn(),
    });

    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.emit({ kind: 'ready', sessionId: 'session-1' });
    const session = await start;

    expect(factory).toHaveBeenCalledOnce();
    expect(worker.posted[0]).toMatchObject({
      kind: 'start',
      sessionId: 'session-1',
      program: {
        entryModule: 'main.js',
        modules: { 'main.js': 'export default 7;' },
      },
    });
    await session.stop('host-request');
    expect(worker.terminated).toBe(true);
    await expect(session.closed).resolves.toEqual({
      kind: 'stopped',
      reason: 'host-request',
    });
  });

  it('forwards only bounded worker RPC bytes and terminates on protocol confusion', async () => {
    const worker = new FakeWorker();
    const receive = vi.fn(async () => undefined);
    const vm = new QuickJsWorkerVm({
      createWorker: () => worker,
      loadWasm: async () => new Uint8Array([0]),
      loadProgram: async () => ({
        entryModule: 'main.js',
        modules: { 'main.js': 'export default null;' },
      }),
    });
    const opening = vm.start({
      artifact: artifact(),
      sessionId: 'session-2',
      signal: new AbortController().signal,
      receive,
    });
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.emit({ kind: 'ready', sessionId: 'session-2' });
    const session = await opening;

    worker.emit({
      kind: 'rpc',
      sessionId: 'session-2',
      bytes: new Uint8Array([1, 2]),
    });
    await vi.waitFor(() =>
      expect(receive).toHaveBeenCalledWith(new Uint8Array([1, 2])),
    );
    worker.emit({
      kind: 'rpc',
      sessionId: 'forged',
      bytes: new Uint8Array([3]),
    });

    await expect(session.closed).resolves.toMatchObject({ kind: 'crashed' });
    expect(worker.terminated).toBe(true);
  });

  it('makes abort and stop races exactly-once terminal', async () => {
    const worker = new FakeWorker();
    const abort = new AbortController();
    const opening = new QuickJsWorkerVm({
      createWorker: () => worker,
      loadWasm: async () => new Uint8Array([0]),
      loadProgram: async () => ({
        entryModule: 'main.js',
        modules: { 'main.js': 'export default null;' },
      }),
    }).start({
      artifact: artifact(),
      sessionId: 'session-3',
      signal: abort.signal,
      receive: vi.fn(),
    });
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.emit({ kind: 'ready', sessionId: 'session-3' });
    const session = await opening;
    abort.abort();
    await session.stop('host-request');
    await expect(session.closed).resolves.toEqual({
      kind: 'stopped',
      reason: 'session-closed',
    });
    expect(worker.terminated).toBe(true);
  });
});
