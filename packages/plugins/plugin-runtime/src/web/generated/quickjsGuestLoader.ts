export interface QuickJsGuestProgram {
  entryModule: string;
  modules: Readonly<Record<string, string>>;
}

export interface QuickJsGuestLimits {
  sourceBytes: number;
  resultBytes: number;
  rpcFrameBytes: number;
  rpcCalls: number;
  pendingJobs: number;
  heapBytes: number;
  stackBytes: number;
  deadlineMs: number;
}

export const DEFAULT_QUICKJS_GUEST_LIMITS: Readonly<QuickJsGuestLimits> = Object.freeze({
  sourceBytes: 4 * 1024 * 1024,
  resultBytes: 4 * 1024 * 1024,
  rpcFrameBytes: 256 * 1024,
  rpcCalls: 1_024,
  pendingJobs: 4_096,
  heapBytes: 64 * 1024 * 1024,
  stackBytes: 512 * 1024,
  deadlineMs: 2_000,
});

export type QuickJsGuestResponse =
  | { status: 'waiting'; rpcCalls: readonly unknown[] }
  | { status: 'completed'; result: unknown; rpcCalls: readonly unknown[] }
  | { status: 'stopped' }
  | { status: 'error'; kind: string; message: string };

export interface QuickJsGuest {
  start(program: QuickJsGuestProgram): QuickJsGuestResponse;
  resolve(sequence: number, ok: boolean, payload: unknown): QuickJsGuestResponse;
  stop(): QuickJsGuestResponse;
}

export class QuickJsGuestUnavailableError extends Error {
  readonly kind = 'RuntimeUnavailable' as const;

  constructor(message: string) {
    super(message);
    this.name = 'QuickJsGuestUnavailableError';
  }
}

interface GuestExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  crystal_guest_alloc(length: number): number;
  crystal_guest_dealloc(pointer: number, length: number): void;
  crystal_guest_session(pointer: number, length: number): bigint;
}

const WASI_SUCCESS = 0;
const WASI_BADF = 8;

export async function loadQuickJsGuest(
  bytes: Uint8Array,
  limits: Readonly<QuickJsGuestLimits> = DEFAULT_QUICKJS_GUEST_LIMITS,
): Promise<QuickJsGuest> {
  if (typeof WebAssembly === 'undefined') {
    throw new QuickJsGuestUnavailableError('WebAssembly is unavailable');
  }
  if (!globalThis.crypto?.getRandomValues) {
    throw new QuickJsGuestUnavailableError('cryptographic randomness is unavailable for engine internals');
  }
  if (!globalThis.performance?.now) {
    throw new QuickJsGuestUnavailableError('monotonic time is unavailable for guest deadlines');
  }

  const state: { memory?: WebAssembly.Memory } = {};
  const view = (): DataView => {
    if (!state.memory) throw new QuickJsGuestUnavailableError('guest memory is unavailable during WASI call');
    return new DataView(state.memory.buffer);
  };
  const wasi = {
    random_get(pointer: number, length: number): number {
      if (!state.memory) throw new QuickJsGuestUnavailableError('guest memory is unavailable during random_get');
      const target = new Uint8Array(state.memory.buffer, pointer, length);
      for (let offset = 0; offset < target.length; offset += 65_536) {
        globalThis.crypto.getRandomValues(target.subarray(offset, Math.min(offset + 65_536, target.length)));
      }
      return WASI_SUCCESS;
    },
    environ_sizes_get(countPointer: number, sizePointer: number): number {
      view().setUint32(countPointer, 0, true);
      view().setUint32(sizePointer, 0, true);
      return WASI_SUCCESS;
    },
    environ_get(): number {
      return WASI_SUCCESS;
    },
    clock_time_get(_clockId: number, _precision: bigint, timePointer: number): number {
      const nanoseconds = BigInt(Math.floor(globalThis.performance.now() * 1_000_000));
      view().setBigUint64(timePointer, nanoseconds, true);
      return WASI_SUCCESS;
    },
    fd_close(): number {
      return WASI_BADF;
    },
    fd_fdstat_get(): number {
      return WASI_BADF;
    },
    fd_prestat_get(): number {
      return WASI_BADF;
    },
    fd_prestat_dir_name(): number {
      return WASI_BADF;
    },
    fd_seek(): number {
      return WASI_BADF;
    },
    fd_write(_fd: number, _iovs: number, _iovsLength: number, writtenPointer: number): number {
      view().setUint32(writtenPointer, 0, true);
      return WASI_BADF;
    },
    proc_exit(code: number): never {
      throw new QuickJsGuestUnavailableError(`guest attempted WASI process exit (${code})`);
    },
  };

  const module = await WebAssembly.compile(Uint8Array.from(bytes));
  const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi });
  const exports = assertGuestExports(instance.exports);
  state.memory = exports.memory;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });

  const call = (command: unknown): QuickJsGuestResponse => {
    const request = encoder.encode(JSON.stringify(command));
    const requestPointer = exports.crystal_guest_alloc(request.length);
    try {
      new Uint8Array(exports.memory.buffer, requestPointer, request.length).set(request);
      const packed = exports.crystal_guest_session(requestPointer, request.length);
      const responsePointer = Number(packed & 0xffff_ffffn);
      const responseLength = Number(packed >> 32n);
      try {
        const response = new Uint8Array(exports.memory.buffer, responsePointer, responseLength).slice();
        return JSON.parse(decoder.decode(response)) as QuickJsGuestResponse;
      } finally {
        exports.crystal_guest_dealloc(responsePointer, responseLength);
      }
    } finally {
      exports.crystal_guest_dealloc(requestPointer, request.length);
    }
  };

  return {
    start(program) {
      return call({ command: 'start', program, limits });
    },
    resolve(sequence, ok, payload) {
      return call({ command: 'resolve', sequence, ok, payload });
    },
    stop() {
      return call({ command: 'stop' });
    },
  };
}

function assertGuestExports(exports: WebAssembly.Exports): GuestExports {
  if (
    !(exports.memory instanceof WebAssembly.Memory) ||
    typeof exports.crystal_guest_alloc !== 'function' ||
    typeof exports.crystal_guest_dealloc !== 'function' ||
    typeof exports.crystal_guest_session !== 'function'
  ) {
    throw new QuickJsGuestUnavailableError('WASM module does not expose the pinned Crystal guest ABI');
  }
  return exports as GuestExports;
}
