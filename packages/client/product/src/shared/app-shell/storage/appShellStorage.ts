const PREFIX = 'app-shell:';

const namespaced = (key: string): string => `${PREFIX}${key}`;

function get<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(namespaced(key));
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function set<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(namespaced(key), JSON.stringify(value));
  } catch {
    // Storage can be unavailable or full; shell preferences are best effort.
  }
}

function remove(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(namespaced(key));
  } catch {
    // Storage can be unavailable; there is nothing else to clean up.
  }
}

export const appShellStorage = { get, set, remove };
