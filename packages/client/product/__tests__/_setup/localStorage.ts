/**
 * jsdom (as configured for this repo) doesn't expose a working `localStorage`,
 * and Node 22+'s experimental Web Storage global is unconfigured — so any DOM
 * test that persists editor state (via `editorStorage` → `window.localStorage`)
 * would hit an `undefined` store. Install ONE in-memory implementation on
 * `window` + `globalThis` for every DOM test, so individual tests no longer have
 * to polyfill their own. Tests that need a spy still override it locally
 * (`Object.defineProperty` / `vi.stubGlobal`) — this is only the default backing.
 */

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  } as Storage;
}

const storage = createMemoryStorage();

for (const target of [
  globalThis,
  typeof window !== 'undefined' ? window : undefined,
]) {
  if (!target) continue;
  Object.defineProperty(target, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}
