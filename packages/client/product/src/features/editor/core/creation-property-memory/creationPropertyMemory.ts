import {
  getCreationDefinitionByType,
  NODE_TYPES,
  type CreationPropertiesByNodeType,
  type CreationPropertyFieldDefinitions,
  type SessionStickyPropertyMemory,
} from '@repo/engine/nodes';
import {
  editorSessionStorage,
  type EditorSessionStorage,
} from '@/features/editor/core/storage/editorSessionStorage';
import {
  createSessionStickyPropertyStore,
  type SessionStickyPropertyStore,
} from './createSessionStickyPropertyStore';

type PropertyMemoryDefinitionMap<PropertiesByType extends object> = {
  readonly [
    Type in keyof PropertiesByType
  ]: PropertiesByType[Type] extends object
    ? SessionStickyPropertyMemory<PropertiesByType[Type]>
    : PropertiesByType[Type] extends null
      ? null
      : never;
};

export interface CreationPropertyMemoryForTypes<
  PropertiesByType extends object,
> {
  get<Type extends keyof PropertiesByType & string>(
    type: Type,
  ): PropertiesByType[Type];
  capture<Type extends keyof PropertiesByType & string>(
    type: Type,
    value: PropertiesByType[Type],
  ): boolean;
  reset(type: keyof PropertiesByType & string): void;
  resetAll(): void;
}

interface PropertyMemoryDefinitionEntry {
  readonly type: string;
  readonly propertyMemory: unknown;
}

type RuntimeProperties = Record<string, unknown>;
type RuntimeDefinition = SessionStickyPropertyMemory<RuntimeProperties>;
type RuntimeStore = SessionStickyPropertyStore<RuntimeProperties>;

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRuntimeFieldDefinitions(
  value: unknown,
): value is CreationPropertyFieldDefinitions<RuntimeProperties> {
  if (!isRecord(value)) return false;

  return Object.values(value).every(
    (field) =>
      isRecord(field) &&
      typeof field.key === 'string' &&
      typeof field.parse === 'function' &&
      typeof field.equals === 'function',
  );
}

function isRuntimeDefinition(value: unknown): value is RuntimeDefinition {
  const capture = isRecord(value) ? value.capture : undefined;
  const hasValidCapture =
    isRecord(capture) &&
    (capture.kind === 'external' ||
      (capture.kind === 'node-snapshot' &&
        typeof capture.snapshot === 'function'));

  return (
    isRecord(value) &&
    value.kind === 'session-sticky' &&
    isRecord(value.baseline) &&
    isRuntimeFieldDefinitions(value.fields) &&
    hasValidCapture
  );
}

function storageKeyFor(type: string): string {
  return `creationPropertyMemory:${type}`;
}

function createCreationPropertyMemoryRuntime<PropertiesByType extends object>(
  definitions: readonly PropertyMemoryDefinitionEntry[],
  storage: EditorSessionStorage,
): CreationPropertyMemoryForTypes<PropertiesByType> {
  type Type = keyof PropertiesByType & string;
  const definitionsByType = new Map<string, unknown>();
  for (const definition of definitions) {
    if (definitionsByType.has(definition.type)) {
      throw new Error(
        `Duplicate creation property memory definition: ${definition.type}`,
      );
    }
    definitionsByType.set(definition.type, definition.propertyMemory);
  }

  const stores = new Map<string, RuntimeStore | null>();

  const resolveStore = (type: string): RuntimeStore | null => {
    if (stores.has(type)) return stores.get(type) ?? null;

    if (!definitionsByType.has(type)) {
      throw new Error(`Missing creation property memory definition: ${type}`);
    }
    const definition = definitionsByType.get(type);
    if (definition === null) {
      stores.set(type, null);
      return null;
    }
    if (!isRuntimeDefinition(definition)) {
      throw new Error(`Invalid creation property memory definition: ${type}`);
    }

    const store = createSessionStickyPropertyStore({
      storageKey: storageKeyFor(type),
      baseline: definition.baseline,
      fields: definition.fields,
      storage,
    });
    stores.set(type, store);
    return store;
  };

  function get<RequestedType extends Type>(
    type: RequestedType,
  ): PropertiesByType[RequestedType];
  function get(type: Type): unknown {
    return resolveStore(type)?.get() ?? null;
  }

  function capture<RequestedType extends Type>(
    type: RequestedType,
    value: PropertiesByType[RequestedType],
  ): boolean;
  function capture(type: Type, value: unknown): boolean {
    const store = resolveStore(type);
    return store !== null && isRecord(value) ? store.capture(value) : false;
  }

  function reset(type: Type): void {
    resolveStore(type)?.reset();
  }

  function resetAll(): void {
    definitions.forEach(({ type }) => resolveStore(type)?.reset());
  }

  return {
    get,
    capture,
    reset,
    resetAll,
  };
}

const ENGINE_DEFINITION_ENTRIES: readonly PropertyMemoryDefinitionEntry[] =
  NODE_TYPES.map((type) => ({
    type,
    propertyMemory: getCreationDefinitionByType(type).propertyMemory,
  }));

export type CreationPropertyMemory =
  CreationPropertyMemoryForTypes<CreationPropertiesByNodeType>;

export function createCreationPropertyMemory(
  storage: EditorSessionStorage = editorSessionStorage,
): CreationPropertyMemory {
  return createCreationPropertyMemoryRuntime<CreationPropertiesByNodeType>(
    ENGINE_DEFINITION_ENTRIES,
    storage,
  );
}

export function createCreationPropertyMemoryFromDefinitions<
  PropertiesByType extends object,
>(
  definitions: PropertyMemoryDefinitionMap<PropertiesByType>,
  storage: EditorSessionStorage = editorSessionStorage,
): CreationPropertyMemoryForTypes<PropertiesByType> {
  const entries = Object.entries(definitions).map(
    ([type, propertyMemory]): PropertyMemoryDefinitionEntry => ({
      type,
      propertyMemory,
    }),
  );

  return createCreationPropertyMemoryRuntime<PropertiesByType>(
    entries,
    storage,
  );
}

export const creationPropertyMemory = createCreationPropertyMemory();
