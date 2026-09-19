/**
 * Environment gaps that must be closed BEFORE the product is imported, as
 * opposed to before each boot — so this runs as a vitest `setupFiles` entry
 * rather than from `bootEditor`.
 *
 * `window.localStorage` is the one such gap today. It is absent in this jsdom
 * environment (`sessionStorage` is present, which is what makes it easy to
 * miss) and the product's app-theme store persists through it. zustand's
 * `persist` middleware resolves its storage ONCE, when the store module is
 * first imported — so a stub installed per boot is captured as `undefined` and
 * every later write throws inside the middleware. `installJsdomStubs` is
 * therefore the wrong owner for it, timing aside.
 *
 * In-memory and process-wide: the harness wants a browser-shaped API, not
 * persistence between workers. `resetModuleGlobals` restores the theme store
 * itself, which writes its default straight back through here, so a run always
 * starts from the same persisted value.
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
