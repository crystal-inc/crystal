import './installCanvasTheme';

/**
 * Must run BEFORE the product is imported, not before each boot — a vitest `setupFiles` entry
 * rather than `bootEditor` logic. `window.localStorage` is absent in jsdom, and zustand's
 * `persist` middleware resolves its storage ONCE at module-import time, so a per-boot stub
 * would be captured as `undefined` and every later write would throw.
 *
 * In-memory and process-wide, not per-worker — `resetModuleGlobals` restores the theme
 * store's default straight back through here, so a run always starts from the same value.
 */
const entries = new Map<string, string>();

const memoryStorage: Storage = {
  get length(): number {
    return entries.size;
  },
  key: (index: number): string | null => [...entries.keys()][index] ?? null,
  getItem: (key: string): string | null => entries.get(key) ?? null,
  setItem: (key: string, value: string): void => {
    entries.set(key, String(value));
  },
  removeItem: (key: string): void => {
    entries.delete(key);
  },
  clear: (): void => {
    entries.clear();
  },
};

if (typeof window !== 'undefined' && !window.localStorage) {
  Object.defineProperty(window, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
}
