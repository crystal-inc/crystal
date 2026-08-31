// packages/renderer/__tests__/render-core/gpu/gpuTimingOptIn.test.ts
import { describe, expect, it } from 'vitest';
import {
  GPU_TIMING_OPT_IN_KEY,
  readGpuTimingOptIn,
  type OptInStorage,
} from '../../../src/render-core/gpu/gpuTimingOptIn';

function memoryStorage(initial: Record<string, string> = {}): OptInStorage & {
  readonly entries: Map<string, string>;
} {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
  };
}

describe('readGpuTimingOptIn', () => {
  it('is off with nothing asking for it', () => {
    expect(readGpuTimingOptIn('', memoryStorage())).toBe(false);
    expect(readGpuTimingOptIn(null, null)).toBe(false);
    expect(readGpuTimingOptIn('?other=1', memoryStorage())).toBe(false);
  });

  it('honours the query parameter and remembers it for the tab', () => {
    const storage = memoryStorage();

    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}=1`, storage)).toBe(
      true,
    );
    expect(storage.entries.get(GPU_TIMING_OPT_IN_KEY)).toBe('1');
    // A reload without the parameter keeps it on.
    expect(readGpuTimingOptIn('', storage)).toBe(true);
  });

  it('accepts a bare parameter as a request to switch on', () => {
    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}`, null)).toBe(true);
  });

  it('lets the parameter switch it back off and forget it', () => {
    const storage = memoryStorage({ [GPU_TIMING_OPT_IN_KEY]: '1' });

    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}=0`, storage)).toBe(
      false,
    );
    expect(storage.entries.has(GPU_TIMING_OPT_IN_KEY)).toBe(false);
  });

  it('ignores a value it does not understand', () => {
    const storage = memoryStorage();

    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}=maybe`, storage)).toBe(
      false,
    );
    expect(storage.entries.size).toBe(0);
  });

  it('survives storage that throws', () => {
    const hostile: OptInStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };

    expect(readGpuTimingOptIn('', hostile)).toBe(false);
    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}=1`, hostile)).toBe(
      true,
    );
  });
});
