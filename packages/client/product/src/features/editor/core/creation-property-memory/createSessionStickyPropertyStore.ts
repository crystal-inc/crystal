import type { CreationPropertyFieldDefinitions } from '@repo/engine/nodes';
import type { EditorSessionStorage } from '@/features/editor/core/storage/editorSessionStorage';

const STORED_VALUE_VERSION = 1;

export interface SessionStickyPropertyStore<Value extends object> {
  get(): Value;
  capture(value: Value): boolean;
  reset(): void;
}

interface CreateSessionStickyPropertyStoreOptions<Value extends object> {
  readonly storageKey: string;
  readonly baseline: Value;
  readonly fields: CreationPropertyFieldDefinitions<Value>;
  readonly storage: EditorSessionStorage;
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<PropertyKey, unknown>,
  expectedKeys: readonly string[],
): boolean {
  const actualKeys = Object.keys(value);
  return (
    actualKeys.length === expectedKeys.length &&
    expectedKeys.every((key) => Object.hasOwn(value, key))
  );
}

function fieldKeysFor<Value extends object>(
  fields: CreationPropertyFieldDefinitions<Value>,
): (keyof Value & string)[] {
  const keys: (keyof Value & string)[] = [];
  for (const key in fields) {
    if (Object.hasOwn(fields, key)) keys.push(key as keyof Value & string);
  }
  return keys;
}

function parseSnapshot<Value extends object>(
  value: unknown,
  baseline: Value,
  fields: CreationPropertyFieldDefinitions<Value>,
): Value | null {
  if (!isRecord(value)) return null;

  const fieldKeys = fieldKeysFor(fields);
  if (!hasExactKeys(value, fieldKeys)) return null;

  const parsed = { ...baseline };
  for (const key of fieldKeys) {
    const field = fields[key];
    const parsedField = field.parse(Reflect.get(value, field.key));
    if (parsedField === null) return null;
    Reflect.set(parsed, field.key, parsedField);
  }
  return parsed;
}

function parseStoredValue<Value extends object>(
  stored: unknown,
  baseline: Value,
  fields: CreationPropertyFieldDefinitions<Value>,
): Value | null {
  if (!isRecord(stored) || !hasExactKeys(stored, ['version', 'value'])) {
    return null;
  }

  const version = stored.version;
  const storedValue = stored.value;
  if (version !== STORED_VALUE_VERSION) return null;
  return parseSnapshot(storedValue, baseline, fields);
}

function valuesEqual<Value extends object>(
  left: Value,
  right: Value,
  fields: CreationPropertyFieldDefinitions<Value>,
): boolean {
  for (const key in fields) {
    if (!Object.hasOwn(fields, key)) continue;
    const field = fields[key];
    if (
      !field.equals(Reflect.get(left, field.key), Reflect.get(right, field.key))
    ) {
      return false;
    }
  }
  return true;
}

export function createSessionStickyPropertyStore<Value extends object>({
  storageKey,
  baseline,
  fields,
  storage,
}: CreateSessionStickyPropertyStoreOptions<Value>): SessionStickyPropertyStore<Value> {
  const canonicalBaseline = parseSnapshot(baseline, baseline, fields);
  if (canonicalBaseline === null) {
    throw new Error(`Invalid session-sticky baseline for "${storageKey}"`);
  }

  let initialized = false;
  let current = canonicalBaseline;

  const copyCurrent = (): Value => {
    const copy = parseSnapshot(current, canonicalBaseline, fields);
    if (copy === null) {
      throw new Error(`Invalid session-sticky snapshot for "${storageKey}"`);
    }
    return copy;
  };

  const initialize = (): Value => {
    if (initialized) return copyCurrent();
    initialized = true;

    try {
      current =
        parseStoredValue(storage.read(storageKey), canonicalBaseline, fields) ??
        canonicalBaseline;
    } catch {
      current = canonicalBaseline;
    }
    return copyCurrent();
  };

  return {
    get: initialize,
    capture(value) {
      const parsed = parseSnapshot(value, canonicalBaseline, fields);
      if (parsed === null || valuesEqual(initialize(), parsed, fields)) {
        return false;
      }

      current = parsed;
      try {
        storage.write(storageKey, {
          version: STORED_VALUE_VERSION,
          value: copyCurrent(),
        });
      } catch {
        // The in-memory snapshot remains authoritative for this session.
      }
      return true;
    },
    reset() {
      initialized = true;
      current = canonicalBaseline;
      try {
        storage.remove(storageKey);
      } catch {
        // The in-memory baseline remains authoritative for this session.
      }
    },
  };
}
