import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import {
  DEFAULT_TEXT_CREATION_DEFAULTS,
  type TextCreationDefaults,
} from '@repo/engine/nodes';
import type { EditorSessionStorage } from '@/features/editor/core/storage/editorSessionStorage';
import {
  TEXT_CREATION_DEFAULTS_KEY,
  createTextCreationDefaultsStore,
} from '@/features/editor/core/text-creation-defaults/textCreationDefaultsStore';

interface MemoryStorage {
  readonly port: EditorSessionStorage;
  readonly reads: () => number;
  readonly removes: () => readonly string[];
  readonly writes: () => readonly unknown[];
  readonly raw: () => unknown;
}

function createMemoryStorage(initial: unknown = null): MemoryStorage {
  let raw = initial;
  let readCount = 0;
  const removed: string[] = [];
  const written: unknown[] = [];

  return {
    port: {
      read<T>(_key: string, schema: ZodType<T>): T | null {
        readCount += 1;
        const result = schema.safeParse(raw);
        return result.success ? result.data : null;
      },
      write<T>(_key: string, value: T): void {
        raw = value;
        written.push(value);
      },
      remove(key): void {
        raw = null;
        removed.push(key);
      },
    },
    reads: () => readCount,
    removes: () => removed,
    writes: () => written,
    raw: () => raw,
  };
}

function changedDefaults(
  overrides: Partial<TextCreationDefaults> = {},
): TextCreationDefaults {
  return {
    ...DEFAULT_TEXT_CREATION_DEFAULTS,
    fontFamily: 'Roboto',
    fontSize: 18.5,
    lineHeight: { unit: 'percent', value: 145 },
    letterSpacing: { unit: 'px', value: 1.25 },
    horizontalAlignment: 'center',
    verticalAlignment: 'middle',
    ...overrides,
  };
}

describe('textCreationDefaultsStore', () => {
  it('reads storage lazily once and falls back to the complete baseline', () => {
    const memory = createMemoryStorage();
    const store = createTextCreationDefaultsStore(memory.port);

    expect(memory.reads()).toBe(0);
    expect(store.getCurrent()).toEqual(DEFAULT_TEXT_CREATION_DEFAULTS);
    expect(store.getCurrent()).toEqual(DEFAULT_TEXT_CREATION_DEFAULTS);
    expect(memory.reads()).toBe(1);
  });

  it('loads the exact valid version-1 payload', () => {
    const expected = changedDefaults();
    const memory = createMemoryStorage({ version: 1, value: expected });
    const store = createTextCreationDefaultsStore(memory.port);

    expect(store.getCurrent()).toEqual(expected);
  });

  it.each([
    { version: 2, value: changedDefaults() },
    { version: 1, value: { fontFamily: 'Inter' } },
    {
      version: 1,
      value: { ...changedDefaults(), fontSize: 100_001 },
    },
    {
      version: 1,
      value: { ...changedDefaults(), unexpected: true },
    },
  ])('falls back atomically for invalid payload %#', (payload) => {
    const memory = createMemoryStorage(payload);
    const store = createTextCreationDefaultsStore(memory.port);

    expect(store.getCurrent()).toEqual(DEFAULT_TEXT_CREATION_DEFAULTS);
  });

  it('updates memory before a best-effort write that throws', () => {
    const next = changedDefaults();
    let store: ReturnType<typeof createTextCreationDefaultsStore>;
    const storage: EditorSessionStorage = {
      read: () => null,
      write: () => {
        expect(store.getCurrent()).toEqual(next);
        throw new Error('write blocked');
      },
      remove: () => undefined,
    };
    store = createTextCreationDefaultsStore(storage);

    expect(() => store.capture(next)).not.toThrow();
    expect(store.getCurrent()).toEqual(next);
  });

  it('deduplicates equal snapshots and writes changed snapshots immediately', () => {
    const memory = createMemoryStorage();
    const store = createTextCreationDefaultsStore(memory.port);
    const first = changedDefaults();
    const second = changedDefaults({ fontSize: 24 });

    expect(store.capture(first)).toBe(true);
    expect(memory.writes()).toHaveLength(1);
    expect(store.capture({ ...first })).toBe(false);
    expect(memory.writes()).toHaveLength(1);
    expect(store.capture(second)).toBe(true);
    expect(memory.writes()).toHaveLength(2);
    expect(memory.raw()).toEqual({ version: 1, value: second });
  });

  it('restores persisted defaults in a new coordinator instance', () => {
    const memory = createMemoryStorage();
    const firstStore = createTextCreationDefaultsStore(memory.port);
    const expected = changedDefaults();
    firstStore.capture(expected);

    const reloadedStore = createTextCreationDefaultsStore(memory.port);

    expect(reloadedStore.getCurrent()).toEqual(expected);
    expect(memory.raw()).toEqual({ version: 1, value: expected });
  });

  it('resets live and persisted defaults to an eagerly initialized baseline', () => {
    const persisted = { version: 1, value: changedDefaults() };
    const changedMemory = createMemoryStorage(persisted);
    const changedStore = createTextCreationDefaultsStore(changedMemory.port);
    changedStore.capture(changedDefaults({ fontSize: 24 }));

    changedStore.resetToBaseline();

    expect(changedStore.getCurrent()).toEqual(DEFAULT_TEXT_CREATION_DEFAULTS);
    expect(changedMemory.raw()).toBeNull();
    expect(changedMemory.removes()).toEqual([TEXT_CREATION_DEFAULTS_KEY]);
    expect(changedMemory.reads()).toBe(1);

    const baselineMemory = createMemoryStorage(persisted);
    const baselineStore = createTextCreationDefaultsStore(baselineMemory.port);

    baselineStore.resetToBaseline();

    expect(baselineStore.getCurrent()).toEqual(DEFAULT_TEXT_CREATION_DEFAULTS);
    expect(baselineMemory.raw()).toBeNull();
    expect(baselineMemory.removes()).toEqual([TEXT_CREATION_DEFAULTS_KEY]);
    expect(baselineMemory.reads()).toBe(0);
  });

  it('keeps the reset baseline authoritative when persistence removal throws', () => {
    const removed: string[] = [];
    const storage: EditorSessionStorage = {
      read: () => null,
      write: () => undefined,
      remove: (key) => {
        removed.push(key);
        throw new Error('remove blocked');
      },
    };
    const store = createTextCreationDefaultsStore(storage);
    const changed = changedDefaults();
    store.capture(changed);
    expect(store.getCurrent()).toEqual(changed);

    expect(() => store.resetToBaseline()).not.toThrow();

    expect(store.getCurrent()).toEqual(DEFAULT_TEXT_CREATION_DEFAULTS);
    expect(removed).toEqual([TEXT_CREATION_DEFAULTS_KEY]);
  });

  it('writes the domain payload under its exact key', () => {
    const calls: Array<{ key: string; value: unknown }> = [];
    const storage: EditorSessionStorage = {
      read: () => null,
      write: (key, value) => {
        calls.push({ key, value });
      },
      remove: () => undefined,
    };
    const store = createTextCreationDefaultsStore(storage);
    const value = changedDefaults();

    store.capture(value);

    expect(calls).toEqual([
      {
        key: TEXT_CREATION_DEFAULTS_KEY,
        value: { version: 1, value },
      },
    ]);
  });
});
