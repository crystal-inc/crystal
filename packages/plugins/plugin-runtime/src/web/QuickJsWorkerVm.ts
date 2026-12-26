import { MAX_RPC_MESSAGE_BYTES } from '../rpc/envelope';
import { parsePluginPackage } from '../package/archive';
import type { InstalledPluginArtifact } from '../install/PluginArtifactStore';
import type {
  PluginVm,
  PluginVmExit,
  PluginVmSession,
  PluginVmStart,
  PluginVmStopReason,
} from '../vm/PluginVm';
import type {
  QuickJsGuestLimits,
  QuickJsGuestProgram,
} from './generated/quickjsGuestLoader';
import { DEFAULT_QUICKJS_GUEST_LIMITS } from './generated/quickjsGuestLoader';

export interface PluginWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export type PluginWorkerFactory = (
  signal: AbortSignal,
) => PluginWorker | Promise<PluginWorker>;

interface QuickJsWorkerVmOptions {
  readonly createWorker?: PluginWorkerFactory;
  readonly loadWasm?: () => Promise<Uint8Array>;
  readonly loadProgram?: (
    artifact: InstalledPluginArtifact,
  ) => Promise<QuickJsGuestProgram>;
  readonly limits?: Readonly<QuickJsGuestLimits>;
}

type WorkerInbound =
  | {
      readonly kind: 'start';
      readonly sessionId: string;
      readonly wasmBytes: Uint8Array;
      readonly program: QuickJsGuestProgram;
      readonly limits: Readonly<QuickJsGuestLimits>;
    }
  | {
      readonly kind: 'host';
      readonly sessionId: string;
      readonly bytes: Uint8Array;
    }
  | { readonly kind: 'stop'; readonly sessionId: string };

type WorkerOutbound =
  | { readonly kind: 'ready'; readonly sessionId: string }
  | {
      readonly kind: 'rpc';
      readonly sessionId: string;
      readonly bytes: Uint8Array;
    }
  | { readonly kind: 'complete'; readonly sessionId: string }
  | {
      readonly kind: 'failure';
      readonly sessionId: string;
      readonly message?: string;
    };

export class QuickJsWorkerVm implements PluginVm {
  readonly #createWorker: PluginWorkerFactory;
  readonly #loadWasm: () => Promise<Uint8Array>;
  readonly #loadProgram: (
    artifact: InstalledPluginArtifact,
  ) => Promise<QuickJsGuestProgram>;
  readonly #limits: Readonly<QuickJsGuestLimits>;

  constructor(options: QuickJsWorkerVmOptions = {}) {
    this.#createWorker = options.createWorker ?? defaultWorkerFactory;
    this.#loadWasm = options.loadWasm ?? loadBundledWasm;
    this.#loadProgram = options.loadProgram ?? loadInstalledProgram;
    this.#limits = Object.freeze({
      ...(options.limits ?? DEFAULT_QUICKJS_GUEST_LIMITS),
    });
  }

  async start(input: PluginVmStart): Promise<PluginVmSession> {
    input.signal.throwIfAborted();
    const [program, wasmBytes] = await Promise.all([
      this.#loadProgram(input.artifact),
      this.#loadWasm(),
    ]);
    input.signal.throwIfAborted();
    const worker = await this.#createWorker(input.signal);
    if (input.signal.aborted) {
      worker.terminate();
      input.signal.throwIfAborted();
    }
    let terminal = false;
    let resolveClosed!: (exit: PluginVmExit) => void;
    const closed = new Promise<PluginVmExit>((resolve) => {
      resolveClosed = resolve;
    });
    let resolveReady!: () => void;
    let rejectReady!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });

    const finish = (exit: PluginVmExit): void => {
      if (terminal) return;
      terminal = true;
      input.signal.removeEventListener('abort', abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      resolveClosed(exit);
    };
    const crash = (message: string): void => {
      const error = new Error(message);
      rejectReady(error);
      finish({ kind: 'crashed', error: { kind: 'RuntimeFailure', message } });
    };
    const abort = (): void => {
      rejectReady(input.signal.reason);
      finish({ kind: 'stopped', reason: 'session-closed' });
    };

    worker.onerror = (event) => crash(event.message || 'plugin Worker crashed');
    worker.onmessage = (event) => {
      const message = parseWorkerMessage(event.data);
      if (!message || message.sessionId !== input.sessionId) {
        crash('plugin Worker protocol violation');
        return;
      }
      if (message.kind === 'ready') {
        resolveReady();
      } else if (message.kind === 'rpc') {
        if (message.bytes.byteLength > MAX_RPC_MESSAGE_BYTES) {
          crash('plugin Worker emitted an oversized RPC frame');
          return;
        }
        void input
          .receive(message.bytes.slice())
          .catch(() => crash('plugin RPC transport failed'));
      } else if (message.kind === 'failure') {
        crash(message.message ?? 'plugin guest execution failed');
      }
    };
    input.signal.addEventListener('abort', abort, { once: true });

    const startMessage: WorkerInbound = {
      kind: 'start',
      sessionId: input.sessionId,
      wasmBytes: wasmBytes.slice(),
      program: freezeProgram(program),
      limits: this.#limits,
    };
    try {
      worker.postMessage(startMessage, [startMessage.wasmBytes.buffer]);
      await ready;
    } catch (error) {
      finish({ kind: 'stopped', reason: 'session-closed' });
      throw error;
    }

    return {
      sessionId: input.sessionId,
      closed,
      async post(bytes) {
        if (terminal) throw new Error('plugin Worker session is closed');
        if (bytes.byteLength > MAX_RPC_MESSAGE_BYTES)
          throw new Error('plugin RPC frame is too large');
        const message: WorkerInbound = {
          kind: 'host',
          sessionId: input.sessionId,
          bytes: bytes.slice(),
        };
        worker.postMessage(message, [message.bytes.buffer]);
      },
      async stop(reason: PluginVmStopReason) {
        if (terminal) return;
        const message: WorkerInbound = {
          kind: 'stop',
          sessionId: input.sessionId,
        };
        try {
          worker.postMessage(message);
        } finally {
          finish({ kind: 'stopped', reason });
        }
      },
    };
  }
}

function defaultWorkerFactory(signal: AbortSignal): Promise<PluginWorker> {
  if (typeof Worker === 'undefined')
    throw new Error('module Workers are unavailable');
  const worker = new Worker(new URL('./pluginWorker.ts', import.meta.url), {
    type: 'module',
    name: 'crystal-plugin-quickjs',
  });
  return waitForPluginWorker(worker, signal);
}

/** Do not transfer a plugin or its WASM until the dedicated module is listening. */
export function waitForPluginWorker(
  worker: Worker,
  signal: AbortSignal,
): Promise<Worker> {
  return new Promise((resolve, reject) => {
    function cleanup(): void {
      signal.removeEventListener('abort', abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
    }
    function fail(error: unknown): void {
      cleanup();
      worker.terminate();
      reject(error);
    }
    const abort = (): void => fail(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = worker.onmessageerror = () =>
      fail(new Error('plugin Worker could not start'));
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (
        !data ||
        typeof data !== 'object' ||
        !('kind' in data) ||
        data.kind !== 'started'
      )
        return fail(new Error('plugin Worker startup protocol violation'));
      cleanup();
      resolve(worker);
    };
  });
}

async function loadBundledWasm(): Promise<Uint8Array> {
  const response = await fetch(
    new URL('./generated/quickjsGuest.wasm', import.meta.url),
    {
      credentials: 'same-origin',
      cache: 'force-cache',
    },
  );
  if (!response.ok)
    throw new Error('pinned QuickJS guest module is unavailable');
  return new Uint8Array(await response.arrayBuffer());
}

async function loadInstalledProgram(
  artifact: InstalledPluginArtifact,
): Promise<QuickJsGuestProgram> {
  const parsed = await parsePluginPackage(artifact.packageBytes);
  if (!parsed.ok || parsed.artifact.manifest.id !== artifact.pluginId) {
    throw new Error('installed plugin artifact failed revalidation');
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const modules: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const [path, bytes] of parsed.artifact.files) {
    if (path === '/manifest.json') continue;
    try {
      modules[path] = decoder.decode(bytes);
    } catch {
      // Binary assets are never modules. An import of one fails in the closed resolver.
    }
  }
  return freezeProgram({
    entryModule: parsed.artifact.manifest.main.path,
    modules,
  });
}

function freezeProgram(program: QuickJsGuestProgram): QuickJsGuestProgram {
  return Object.freeze({
    entryModule: program.entryModule,
    modules: Object.freeze({ ...program.modules }),
  });
}

function parseWorkerMessage(value: unknown): WorkerOutbound | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const message = value as Partial<WorkerOutbound>;
  if (typeof message.kind !== 'string' || typeof message.sessionId !== 'string')
    return undefined;
  if (message.kind === 'ready' || message.kind === 'complete')
    return message as WorkerOutbound;
  if (message.kind === 'failure') {
    return message.message === undefined || typeof message.message === 'string'
      ? (message as WorkerOutbound)
      : undefined;
  }
  if (message.kind === 'rpc' && message.bytes instanceof Uint8Array)
    return message as WorkerOutbound;
  return undefined;
}
