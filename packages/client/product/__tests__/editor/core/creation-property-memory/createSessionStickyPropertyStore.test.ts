import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CreationPropertyFieldDefinitions } from '@repo/engine/nodes';
import type { EditorSessionStorage } from '@/features/editor/core/storage/editorSessionStorage';
import { createSessionStickyPropertyStore } from '@/features/editor/core/creation-property-memory/createSessionStickyPropertyStore';
import {
  createCreationPropertyMemory,
  createCreationPropertyMemoryFromDefinitions,
} from '@/features/editor/core/creation-property-memory/creationPropertyMemory';

interface FixtureProperties {
  readonly label: string;
  readonly scale: number;
}

const BASELINE: FixtureProperties = {
  label: 'baseline',
  scale: 1,
};

const FIELDS = {
  label: {
    key: 'label',
    parse: (value: unknown) =>
      typeof value === 'string' && value.length > 0 ? value : null,
    equals: (left: string, right: string) =>
      left.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0,
  },
  scale: {
    key: 'scale',
    parse: (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? value : null,
    equals: (left: number, right: number) =>
      Math.abs(left - right) < Number.EPSILON,
  },
} satisfies CreationPropertyFieldDefinitions<FixtureProperties>;

interface MemoryStorage {
  readonly port: EditorSessionStorage;
  readonly readKeys: () => readonly string[];
  readonly reads: () => number;
  readonly removes: () => readonly string[];
  readonly writeKeys: () => readonly string[];
  readonly writes: () => readonly unknown[];
  readonly raw: () => unknown;
}

function createMemoryStorage(initial: unknown = null): MemoryStorage {
  let raw = initial;
  let readCount = 0;
  const readKeys: string[] = [];
  const removed: string[] = [];
  const writeKeys: string[] = [];
  const written: unknown[] = [];

  return {
    port: {
      read(key) {
        readCount += 1;
        readKeys.push(key);
        return raw;
      },
      write(key, value) {
        raw = value;
        writeKeys.push(key);
        written.push(value);
      },
      remove(key) {
        raw = null;
        removed.push(key);
      },
    },
    readKeys: () => readKeys,
    reads: () => readCount,
    removes: () => removed,
    writeKeys: () => writeKeys,
    writes: () => written,
    raw: () => raw,
  };
}

function createFixtureStore(storage: EditorSessionStorage) {
  return createSessionStickyPropertyStore({
    storageKey: 'fixture-properties',
    baseline: BASELINE,
    fields: FIELDS,
    storage,
  });
}

describe('createSessionStickyPropertyStore', () => {
  it('initializes lazily once from the baseline when persistence is absent', () => {
    const memory = createMemoryStorage();
    const store = createFixtureStore(memory.port);

    expect(memory.reads()).toBe(0);
    expect(store.get()).toEqual(BASELINE);
    expect(store.get()).toEqual(BASELINE);
    expect(memory.reads()).toBe(1);
  });

  it('initializes from an exact valid versioned payload', () => {
    const memory = createMemoryStorage({
      version: 1,
      value: { label: 'persisted', scale: 2 },
    });

    expect(createFixtureStore(memory.port).get()).toEqual({
      label: 'persisted',
      scale: 2,
    });
  });

  it('reads the versioned envelope exactly once before validation', () => {
    let versionReads = 0;
    let valueReads = 0;
    const persisted = {
      get version() {
        versionReads += 1;
        return versionReads === 1 ? 1 : 2;
      },
      get value() {
        valueReads += 1;
        return valueReads === 1
          ? { label: 'persisted', scale: 2 }
          : { label: 'changed-between-reads' };
      },
    };

    expect(
      createFixtureStore(createMemoryStorage(persisted).port).get(),
    ).toEqual({
      label: 'persisted',
      scale: 2,
    });
    expect(versionReads).toBe(1);
    expect(valueReads).toBe(1);
  });

  it('reads each persisted field exactly once', () => {
    let labelReads = 0;
    let scaleReads = 0;
    const persistedValue = {
      get label() {
        labelReads += 1;
        return labelReads === 1 ? 'persisted' : '';
      },
      get scale() {
        scaleReads += 1;
        return scaleReads === 1 ? 2 : Number.NaN;
      },
    };

    expect(
      createFixtureStore(
        createMemoryStorage({ version: 1, value: persistedValue }).port,
      ).get(),
    ).toEqual({ label: 'persisted', scale: 2 });
    expect(labelReads).toBe(1);
    expect(scaleReads).toBe(1);
  });

  it('rejects throwing envelope and field getters without losing the baseline', () => {
    const throwingEnvelope = {
      version: 1,
      get value(): unknown {
        throw new Error('value blocked');
      },
    };
    const throwingField = {
      version: 1,
      value: {
        get label(): unknown {
          throw new Error('label blocked');
        },
        scale: 2,
      },
    };

    expect(
      createFixtureStore(createMemoryStorage(throwingEnvelope).port).get(),
    ).toEqual(BASELINE);
    expect(
      createFixtureStore(createMemoryStorage(throwingField).port).get(),
    ).toEqual(BASELINE);
  });

  it.each([
    {
      name: 'missing field',
      persisted: { version: 1, value: { label: 'persisted' } },
    },
    {
      name: 'extra field',
      persisted: {
        version: 1,
        value: { label: 'persisted', scale: 2, unexpected: true },
      },
    },
    {
      name: 'field parser failure',
      persisted: {
        version: 1,
        value: { label: 'persisted', scale: 'invalid' },
      },
    },
    {
      name: 'wrong version',
      persisted: {
        version: 2,
        value: { label: 'persisted', scale: 2 },
      },
    },
    {
      name: 'extra envelope field',
      persisted: {
        version: 1,
        value: { label: 'persisted', scale: 2 },
        unexpected: true,
      },
    },
  ])('rejects an invalid payload with a $name', ({ persisted }) => {
    const memory = createMemoryStorage(persisted);

    expect(createFixtureStore(memory.port).get()).toEqual(BASELINE);
  });

  it('uses field-specific equality and does not write equal snapshots', () => {
    const memory = createMemoryStorage();
    const store = createFixtureStore(memory.port);

    expect(store.capture({ label: 'BASELINE', scale: 1 })).toBe(false);
    expect(memory.writes()).toEqual([]);
  });

  it('completely replaces a changed snapshot in memory and persistence', () => {
    const memory = createMemoryStorage();
    const store = createFixtureStore(memory.port);
    const changed: FixtureProperties = { label: 'changed', scale: 3 };

    expect(store.capture(changed)).toBe(true);

    expect(store.get()).toEqual(changed);
    expect(memory.writes()).toEqual([{ version: 1, value: changed }]);
    expect(memory.raw()).toEqual({ version: 1, value: changed });
  });

  it('owns a canonical snapshot instead of retaining the captured object reference', () => {
    const memory = createMemoryStorage();
    const store = createFixtureStore(memory.port);
    const changed = { label: 'changed', scale: 3 };

    expect(store.capture(changed)).toBe(true);
    changed.label = 'mutated after capture';

    expect(store.get()).toEqual({ label: 'changed', scale: 3 });
    expect(memory.raw()).toEqual({
      version: 1,
      value: { label: 'changed', scale: 3 },
    });
  });

  it('rejects an invalid runtime capture without replacing the current snapshot', () => {
    const memory = createMemoryStorage();
    const store = createFixtureStore(memory.port);
    const invalid = { label: '', scale: 3 } as FixtureProperties;

    expect(store.capture(invalid)).toBe(false);

    expect(store.get()).toEqual(BASELINE);
    expect(memory.writes()).toEqual([]);
  });

  it('removes persistence and eagerly restores the baseline on reset', () => {
    const memory = createMemoryStorage({
      version: 1,
      value: { label: 'persisted', scale: 2 },
    });
    const store = createFixtureStore(memory.port);

    store.reset();

    expect(store.get()).toEqual(BASELINE);
    expect(memory.reads()).toBe(0);
    expect(memory.removes()).toEqual(['fixture-properties']);
    expect(memory.raw()).toBeNull();
  });

  it('falls back to the baseline when reading throws', () => {
    const store = createFixtureStore({
      read: () => {
        throw new Error('read blocked');
      },
      write: () => undefined,
      remove: () => undefined,
    });

    expect(() => store.get()).not.toThrow();
    expect(store.get()).toEqual(BASELINE);
  });

  it('keeps changed memory authoritative when writing throws', () => {
    const changed: FixtureProperties = { label: 'changed', scale: 3 };
    const storage: EditorSessionStorage = {
      read: () => null,
      write: () => {
        expect(store.get()).toEqual(changed);
        throw new Error('write blocked');
      },
      remove: () => undefined,
    };
    const store = createFixtureStore(storage);

    expect(() => store.capture(changed)).not.toThrow();
    expect(store.get()).toEqual(changed);
  });

  it('keeps the baseline authoritative when removal throws', () => {
    const changed: FixtureProperties = { label: 'changed', scale: 3 };
    const storage: EditorSessionStorage = {
      read: () => null,
      write: () => undefined,
      remove: () => {
        throw new Error('remove blocked');
      },
    };
    const store = createFixtureStore(storage);
    store.capture(changed);

    expect(() => store.reset()).not.toThrow();
    expect(store.get()).toEqual(BASELINE);
  });
});

describe('creationPropertyMemory', () => {
  it('lazily reads the sticky definition under its deterministic node-type key', () => {
    const memory = createMemoryStorage();
    const creationPropertyMemory = createCreationPropertyMemory(memory.port);

    expect(memory.reads()).toBe(0);
    expect(creationPropertyMemory.get('text')).toEqual(
      expect.objectContaining({ fontFamily: expect.any(String) }),
    );
    expect(memory.readKeys()).toEqual(['creationPropertyMemory:text']);
  });

  it('rejects one out-of-range text field without retaining sibling fields', () => {
    const memory = createMemoryStorage({
      version: 1,
      value: {
        fontFamily: 'Inter',
        fontWeight: 700,
        fontSize: 100_001,
        lineHeight: { unit: 'auto' },
        letterSpacing: { unit: 'percent', value: 0 },
        horizontalAlignment: 'left',
        verticalAlignment: 'top',
      },
    });
    const creationPropertyMemory = createCreationPropertyMemory(memory.port);

    expect(creationPropertyMemory.get('text')).toEqual({
      fontFamily: 'Inter',
      fontWeight: 400,
      fontSize: 16,
      lineHeight: { unit: 'auto' },
      letterSpacing: { unit: 'percent', value: 0 },
      horizontalAlignment: 'left',
      verticalAlignment: 'top',
    });
  });

  it('returns null without storage access for a type without property memory', () => {
    const memory = createMemoryStorage();
    const creationPropertyMemory = createCreationPropertyMemory(memory.port);

    expect(creationPropertyMemory.get('rect')).toBeNull();
    expect(creationPropertyMemory.capture('rect', null)).toBe(false);
    creationPropertyMemory.reset('rect');

    expect(memory.reads()).toBe(0);
    expect(memory.writes()).toEqual([]);
    expect(memory.removes()).toEqual([]);
  });

  it('captures and resets the complete sticky value through the typed facade', () => {
    const memory = createMemoryStorage();
    const creationPropertyMemory = createCreationPropertyMemory(memory.port);
    const baseline = creationPropertyMemory.get('text');
    const changed = { ...baseline, fontSize: baseline.fontSize + 1 };

    expect(creationPropertyMemory.capture('text', changed)).toBe(true);
    expect(creationPropertyMemory.get('text')).toEqual(changed);

    creationPropertyMemory.reset('text');

    expect(creationPropertyMemory.get('text')).toEqual(baseline);
    expect(memory.removes()).toEqual(['creationPropertyMemory:text']);
  });

  it('roundtrips every canonical frame size through session memory', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (width, height) => {
          const memory = createMemoryStorage();
          const store = createCreationPropertyMemory(memory.port);

          expect(store.capture('frame', { width, height })).toBe(
            width !== 100 || height !== 100,
          );
          expect(store.get('frame')).toEqual({ width, height });
        },
      ),
    );
  });

  it('stores fractional frame sizes as canonical whole-pixel extents', () => {
    const memory = createMemoryStorage();
    const store = createCreationPropertyMemory(memory.port);

    expect(store.capture('frame', { width: 240.5, height: 160.25 })).toBe(true);
    expect(store.get('frame')).toEqual({ width: 241, height: 160 });
    expect(memory.raw()).toEqual({
      version: 1,
      value: { width: 241, height: 160 },
    });
  });

  it('resets frame memory without touching non-sticky types', () => {
    const memory = createMemoryStorage();
    const creationPropertyMemory = createCreationPropertyMemory(memory.port);

    creationPropertyMemory.capture('frame', { width: 200, height: 300 });
    creationPropertyMemory.reset('frame');
    creationPropertyMemory.reset('rect');

    expect(memory.removes()).toEqual(['creationPropertyMemory:frame']);
  });

  it('resets every sticky type without touching non-sticky node types', () => {
    const memory = createMemoryStorage();
    const creationPropertyMemory = createCreationPropertyMemory(memory.port);

    creationPropertyMemory.resetAll();

    expect(memory.reads()).toBe(0);
    expect(memory.removes()).toEqual([
      'creationPropertyMemory:frame',
      'creationPropertyMemory:text',
    ]);
  });

  it('activates a second sticky type from definitions without facade wiring', () => {
    interface FixturePropertiesByType {
      readonly primary: FixtureProperties;
      readonly secondary: FixtureProperties;
      readonly none: null;
    }

    const secondaryBaseline: FixtureProperties = {
      label: 'secondary',
      scale: 2,
    };
    const memory = createMemoryStorage();
    const creationPropertyMemory =
      createCreationPropertyMemoryFromDefinitions<FixturePropertiesByType>(
        {
          primary: {
            kind: 'session-sticky',
            baseline: BASELINE,
            fields: FIELDS,
            capture: { kind: 'external' },
          },
          secondary: {
            kind: 'session-sticky',
            baseline: secondaryBaseline,
            fields: FIELDS,
            capture: { kind: 'external' },
          },
          none: null,
        },
        memory.port,
      );

    expect(creationPropertyMemory.get('secondary')).toEqual(secondaryBaseline);
    expect(
      creationPropertyMemory.capture('secondary', {
        label: 'changed',
        scale: 3,
      }),
    ).toBe(true);
    expect(memory.readKeys()).toEqual(['creationPropertyMemory:secondary']);
    expect(memory.writeKeys()).toEqual(['creationPropertyMemory:secondary']);

    expect(creationPropertyMemory.get('none')).toBeNull();
    expect(memory.reads()).toBe(1);
  });

  it('resets every sticky definition from the single registry', () => {
    interface FixturePropertiesByType {
      readonly primary: FixtureProperties;
      readonly secondary: FixtureProperties;
    }

    const memory = createMemoryStorage();
    const creationPropertyMemory =
      createCreationPropertyMemoryFromDefinitions<FixturePropertiesByType>(
        {
          primary: {
            kind: 'session-sticky',
            baseline: BASELINE,
            fields: FIELDS,
            capture: { kind: 'external' },
          },
          secondary: {
            kind: 'session-sticky',
            baseline: { label: 'secondary', scale: 2 },
            fields: FIELDS,
            capture: { kind: 'external' },
          },
        },
        memory.port,
      );

    creationPropertyMemory.resetAll();

    expect(memory.removes()).toEqual([
      'creationPropertyMemory:primary',
      'creationPropertyMemory:secondary',
    ]);
  });
});
