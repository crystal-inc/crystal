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
  it('is off with empty or unrecognized query and does not change storage', () => {
    const storage = memoryStorage();
    expect(readGpuTimingOptIn('', storage)).toBe(false);
    expect(readGpuTimingOptIn(null, null)).toBe(false);
    expect(readGpuTimingOptIn('?other=1', storage)).toBe(false);
    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}=maybe`, storage)).toBe(
      false,
    );
    expect(storage.entries.size).toBe(0);
  });

  it('remembers opt-in across reload and clears it on explicit opt-out', () => {
    const storage = memoryStorage();
    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}`, null)).toBe(true);
    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}=1`, storage)).toBe(
      true,
    );
    expect(storage.entries.get(GPU_TIMING_OPT_IN_KEY)).toBe('1');
    expect(readGpuTimingOptIn('', storage)).toBe(true);

    expect(readGpuTimingOptIn(`?${GPU_TIMING_OPT_IN_KEY}=0`, storage)).toBe(
      false,
    );
    expect(storage.entries.has(GPU_TIMING_OPT_IN_KEY)).toBe(false);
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
