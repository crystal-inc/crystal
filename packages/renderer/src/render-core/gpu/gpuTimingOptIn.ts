// packages/renderer/src/render-core/gpu/gpuTimingOptIn.ts
//
// How a session says "yes, measure the GPU".
//
// R6 requires the opt-in to be EXPLICIT, and the T9 precedent in this repo says
// where such a switch belongs: `sessionStorage`, deliberately — an opt-in that
// costs the frame something must not outlive the tab that made it. A query
// parameter is accepted too, because the first thing anyone does with a
// measurement toggle is put it in a URL and send it to someone else; taking it
// from the URL also WRITES it to the tab, so a reload keeps it without the
// parameter.
//
// Pure so the rule is testable without a browser: the caller supplies the two
// sources.

/** The `sessionStorage` key and the query parameter share one name. */
export const GPU_TIMING_OPT_IN_KEY = 'crystal.gpuTiming';

/** The subset of `Storage` this reads and writes. */
export interface OptInStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const TRUE_VALUES = new Set(['1', 'true', 'on', 'yes']);
const FALSE_VALUES = new Set(['0', 'false', 'off', 'no']);

/**
 * Whether GPU timing should start enabled for this tab.
 *
 * A query parameter wins over the stored value and is persisted into it, so
 * `?crystal.gpuTiming=1` switches the tab on and `=0` switches it back off. With
 * no parameter the stored value answers, and with neither the answer is `false`
 * — the default is always off.
 */
export function readGpuTimingOptIn(
  search: string | null | undefined,
  storage: OptInStorage | null | undefined,
): boolean {
  const fromQuery = readQuery(search);
  if (fromQuery !== null) {
    if (storage) {
      try {
        if (fromQuery) storage.setItem(GPU_TIMING_OPT_IN_KEY, '1');
        else storage.removeItem(GPU_TIMING_OPT_IN_KEY);
      } catch {
        // A tab with storage denied still honours the parameter for its life.
      }
    }
    return fromQuery;
  }
  if (!storage) return false;
  try {
    const stored = storage.getItem(GPU_TIMING_OPT_IN_KEY);
    return stored !== null && TRUE_VALUES.has(stored.trim().toLowerCase());
  } catch {
    return false;
  }
}

function readQuery(search: string | null | undefined): boolean | null {
  if (!search) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return null;
  }
  const raw = params.get(GPU_TIMING_OPT_IN_KEY);
  if (raw === null) return null;
  const value = raw.trim().toLowerCase();
  // A bare `?crystal.gpuTiming` is a request to switch it on.
  if (value === '') return true;
  if (TRUE_VALUES.has(value)) return true;
  if (FALSE_VALUES.has(value)) return false;
  return null;
}
