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
  if (version !== STORED_VALUE_VERSION || !isRecord(storedValue)) return null;

  const fieldKeys: string[] = [];
  for (const key in fields) {
    if (Object.hasOwn(fields, key)) fieldKeys.push(key);
  }
  if (!hasExactKeys(storedValue, fieldKeys)) return null;

  const parsed = { ...baseline };
  for (const key in fields) {
    if (!Object.hasOwn(fields, key)) continue;
    const field = fields[key];
    const persistedField = Reflect.get(storedValue, field.key);
    const parsedField = field.parse(persistedField);
    if (parsedField === null) return null;
    Reflect.set(parsed, field.key, parsedField);
  }
  return parsed;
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
      !field.equals(
        Reflect.get(left, field.key),
        Reflect.get(right, field.key),
      )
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
  let initialized = false;
  let current = baseline;

  const initialize = (): Value => {
    if (initialized) return current;
    initialized = true;

    try {
      current = parseStoredValue(storage.read(storageKey), baseline, fields) ?? baseline;
    } catch {
      current = baseline;
    }
    return current;
  };

  return {
    get: initialize,
    capture(value) {
      if (valuesEqual(initialize(), value, fields)) return false;

      current = value;
      try {
        storage.write(storageKey, {
          version: STORED_VALUE_VERSION,
          value,
        });
      } catch {
        // The in-memory snapshot remains authoritative for this session.
      }
      return true;
    },
    reset() {
      initialized = true;
      current = baseline;
      try {
        storage.remove(storageKey);
      } catch {
        // The in-memory baseline remains authoritative for this session.
      }
    },
  };
}
