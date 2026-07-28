import type { ZodType } from 'zod';

const PREFIX = 'editor:';

export interface EditorSessionStorage {
  read<T>(key: string, schema: ZodType<T>): T | null;
  write<T>(key: string, value: T): void;
  remove(key: string): void;
}

function namespaced(key: string): string {
  return `${PREFIX}${key}`;
}

function read<T>(key: string, schema: ZodType<T>): T | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.sessionStorage.getItem(namespaced(key));
    if (raw === null) return null;

    const parsed: unknown = JSON.parse(raw);
    const result = schema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function write<T>(key: string, value: T): void {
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
