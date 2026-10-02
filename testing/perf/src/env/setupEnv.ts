import './installCanvasTheme';

/**
 * Must run BEFORE the product is imported, not before each boot — a vitest `setupFiles` entry
 * rather than `bootEditor` logic. Node may expose an unconfigured Web Storage global even
 * when jsdom has a working window storage. Install the harness storage on BOTH surfaces:
 * zustand's `persist` resolves the global ONCE at module-import time, so a per-boot stub
 * would leave every later write using the unusable object.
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

for (const target of [
  globalThis,
  typeof window !== 'undefined' ? window : undefined,
]) {
  if (!target) continue;
  Object.defineProperty(target, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
}
