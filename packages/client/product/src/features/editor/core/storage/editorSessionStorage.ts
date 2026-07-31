const PREFIX = 'editor:';

export interface EditorSessionStorage {
  read(key: string): unknown | null;
  write(key: string, value: unknown): void;
  remove(key: string): void;
}

function namespaced(key: string): string {
  return `${PREFIX}${key}`;
}

function read(key: string): unknown | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.sessionStorage.getItem(namespaced(key));
    if (raw === null) return null;

    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;

  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return;
    window.sessionStorage.setItem(namespaced(key), serialized);
  } catch {
    // Session persistence is best-effort; the domain coordinator keeps memory.
  }
}

function remove(key: string): void {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.removeItem(namespaced(key));
  } catch {
    // An unavailable session store has nothing actionable to remove.
  }
}

export const editorSessionStorage: EditorSessionStorage = {
  read,
  write,
  remove,
};
