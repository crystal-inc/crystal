import type {
  NotifyPort,
  NotifyPortOptions,
} from '../../../src/frontends/runtime/notify';
import type {
  ViewportPort,
  ViewportState,
} from '../../../src/frontends/runtime/viewport';
import type { ImageRegistryPort } from '../../../src/frontends/runtime/image';
import type { KVPort } from '../../../src/frontends/runtime/clientStorage';
import type {
  FontPort,
  FontFamilyStyles,
} from '../../../src/frontends/runtime/fonts';
import type { ExportPort } from '../../../src/frontends/runtime/export';
import type {
  ExportNodeOptions,
  NotifyHandle,
} from '../../../src/frontends/session/types';

/**
 * Fake host PORTS for the R5 side-channel capability tests (layer D). Each records
 * what the capability handed it, so a test asserts the exact boundary shape the
 * capability produced (e.g. figma's `timeout` → the port's `timeoutMs`). R5b's real
 * ports (toaster / focusBounds / doc image registry / IDB KV / font loader) satisfy
 * the SAME interfaces.
 */

export interface FakeNotifyPort extends NotifyPort {
  readonly calls: { message: string; opts?: NotifyPortOptions }[];
  readonly cancels: number;
}
export function makeFakeNotifyPort(): FakeNotifyPort {
  const calls: { message: string; opts?: NotifyPortOptions }[] = [];
  const state = { cancels: 0 };
  return {
    calls,
    get cancels() {
      return state.cancels;
    },
    show(message, opts): NotifyHandle {
      calls.push({ message, opts });
      return { cancel: () => void state.cancels++ };
    },
  };
}

export interface FakeViewportPort extends ViewportPort {
  readonly state: ViewportState;
  readonly focused: string[][];
}
export function makeFakeViewportPort(
  initial: ViewportState = { x: 0, y: 0, zoom: 1 },
): FakeViewportPort {
  const state = { ...initial };
  const focused: string[][] = [];
  return {
    state,
    focused,
    getViewport: () => ({ ...state }),
    setCenter: (x, y) => {
      state.x = x;
      state.y = y;
    },
    setZoom: (zoom) => {
      state.zoom = zoom;
    },
    focusBounds: (ids) => {
      focused.push([...ids]);
    },
  };
}

/** A deterministic content hash for the fake registry — not cryptographic, just stable + collision-light for tests. */
function contentHash(bytes: Uint8Array): string {
  let h = 7;
  for (const b of bytes) h = (h * 31 + b) >>> 0;
  return `sha-${bytes.length}-${h.toString(16)}`;
}

export interface FakeImageRegistryPort extends ImageRegistryPort {
  readonly store: Map<string, Uint8Array>;
}
export function makeFakeImageRegistryPort(): FakeImageRegistryPort {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    add: async (bytes) => {
      const hash = contentHash(bytes);
      store.set(hash, bytes);
      return { hash };
    },
    get: async (hash) => store.get(hash) ?? null,
  };
}

export interface FakeKVPort extends KVPort {
  readonly store: Map<string, unknown>;
}
export function makeFakeKVPort(): FakeKVPort {
  const store = new Map<string, unknown>();
  return {
    store,
    get: async (key) => store.get(key),
    set: async (key, value) => void store.set(key, value),
    keys: async () => [...store.keys()],
    delete: async (key) => void store.delete(key),
  };
}

export interface FakeFontPort extends FontPort {
  readonly loaded: { family: string; style: string }[];
  readonly readyCalls: number;
}
export function makeFakeFontPort(
  families: FontFamilyStyles[] = [
    { family: 'Inter', styles: ['Regular', 'Bold'] },
  ],
): FakeFontPort {
  const loaded: { family: string; style: string }[] = [];
  const state = { readyCalls: 0 };
  return {
    loaded,
    get readyCalls() {
      return state.readyCalls;
    },
    load: async (family, style) => void loaded.push({ family, style }),
    list: async () =>
      families.map((f) => ({ family: f.family, styles: [...f.styles] })),
    awaitReady: async () => void state.readyCalls++,
  };
}

/**
 * Fake EXPORT port (layer D). Records every `(id, opts)` and returns a deterministic
 * payload per neutral format: `svg` → a `<svg …>` STRING carrying the id; encoded formats
 * → a tiny BYTE buffer tagged with the format's ASCII code — so a test asserts both
 * the string/bytes split AND that the façade's per-host settings mapping crossed.
 */
export interface FakeExportPort extends ExportPort {
  readonly calls: { id: string; opts: ExportNodeOptions }[];
}
export function makeFakeExportPort(): FakeExportPort {
  const calls: { id: string; opts: ExportNodeOptions }[] = [];
  return {
    calls,
    exportNode: async (id, opts): Promise<Uint8Array | string> => {
      calls.push({ id, opts });
      if (opts.format === 'svg')
        return `<svg data-id="${id}" data-scale="${opts.scale ?? ''}"></svg>`;
      const tag = { png: 0x50, jpg: 0x4a, pdf: 0x44 }[opts.format];
      return new Uint8Array([tag, Math.round((opts.scale ?? 1) * 10), 0xff]);
    },
  };
}
