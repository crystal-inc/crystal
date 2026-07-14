import type { VariableStore } from '../VariableStore';
import { deriveNameConflicts } from '../conflicts';
import { deepFreezePersistedData, preparePersistedVariableRecord } from '../persistedVariable';
import {
  assertMatchingIdentityString,
  assertValidIdentityString,
  isWellFormedUtf16,
  VariableDataValidationError,
  validateName,
  validateVariablePath,
} from '../validation';
import { specializeDTCGDimension } from '../dtcg-import';
import { isSetStatus, prepareVariableCollection, prepareVariableMode } from '../preparedEntities';
import { variableScopesForExport } from '../scopes';
import {
  type Variable,
  type VariableCollection,
  type VariableMode,
  type VariableSet,
  type VariableImportPlan,
  type SerializedVariableStore,
  type AnyVariableValue,
  type PrimitiveVariableValue,
  type ColorModifier,
  type ImportReport,
  type ImportSkippedEntry,
  type ImportMigratedEntry,
  type SetStatus,
  type VariableScope,
} from '../types';
import {
  parseVariableValue,
  serializeVariableValue,
  internalToDtcgType,
  dtcgToInternalType,
  colorModifierToModify,
  modifyToColorModifier,
  extractModify,
  isDTCGEntry,
  COLOR_MODIFY_EXTENSION_KEY,
  detectCompositionMigration,
  SKIPPED_DTCG_TYPES,
} from './valueCodec';

export interface FlattenResult {
  variables: Record<string, Variable>;
  report: ImportReport;
}

export interface FlattenDTCGOptions {
  readonly setId?: string;
}

export type VariableImportConflictKind = 'PathProjectionConflict';

export class VariableImportConflictError extends Error {
  readonly code = 'VariableImportConflict' as const;
  readonly kind: VariableImportConflictKind;
  readonly setId: string | undefined;
  readonly path: string;
  readonly sourceProjections: readonly (readonly string[])[];

  constructor(
    kind: VariableImportConflictKind,
    setId: string | undefined,
    path: string,
    sourceProjections: readonly (readonly string[])[],
  ) {
    const frozenProjections = Object.freeze(
      sourceProjections.map((projection) => Object.freeze([...projection])),
    );
    const failure = Object.freeze({
      kind,
      setId,
      path,
      sourceProjections: frozenProjections,
    });
    super(`Variable import conflict: ${kind} at ${setId ?? '<unknown>'}/${path}`, {
      cause: failure,
    });
    this.name = 'VariableImportConflictError';
    this.kind = kind;
    this.setId = setId;
    this.path = path;
    this.sourceProjections = frozenProjections;
  }
}

export type VariableExportConflictKind =
  | 'ExactPathConflict'
  | 'TokenGroupConflict'
  | 'VariableNameConflict'
  | 'VariableLocationConflict';

export class VariableExportConflictError extends Error {
  readonly code = 'VariableExportConflict' as const;
  readonly kind: VariableExportConflictKind;

  constructor(kind: VariableExportConflictKind) {
    super(`Variable export conflict: ${kind}`, {
      cause: Object.freeze({ kind }),
    });
    this.name = 'VariableExportConflictError';
    this.kind = kind;
  }
}

export type VariableImportReferenceKind = 'MissingReference' | 'InvalidReference';
export type VariableImportReferenceRelation =
  | 'variable.id'
  | 'collection.modeIds'
  | 'mode.selectedSets'
  | 'setStatuses'
  | 'activeModes.collection'
  | 'activeModes.mode'
  | 'activeModes.membership'
  | 'metadata.baseFontSize';

export interface VariableImportReferenceFailure {
  readonly kind: VariableImportReferenceKind;
  readonly relation: VariableImportReferenceRelation;
  readonly context: Readonly<Record<string, string>>;
}

export class VariableImportReferenceError extends Error {
  readonly code = 'VariableImportReferenceFailed' as const;
  readonly kind: VariableImportReferenceKind;
  readonly relation: VariableImportReferenceRelation;
  readonly context: Readonly<Record<string, string>>;
  readonly failure: VariableImportReferenceFailure;

  constructor(
    kind: VariableImportReferenceKind,
    relation: VariableImportReferenceRelation,
    context: Readonly<Record<string, string>>,
  ) {
    const frozenContext = Object.freeze({ ...context });
    const failure = Object.freeze({ kind, relation, context: frozenContext });
    super(`Variable import reference failed: ${relation}`, { cause: failure });
    this.name = 'VariableImportReferenceError';
    this.kind = kind;
    this.relation = relation;
    this.context = frozenContext;
    this.failure = failure;
  }
}

export type VariableImportValidationFailure =
  | {
      readonly kind: 'InvalidName';
      readonly name: string;
      readonly validationError: string;
    }
  | {
      readonly kind: 'NameConflict';
      readonly conflict: import('../conflicts').VariableNameConflictState;
    };

export class VariableImportValidationError extends Error {
  readonly code = 'VariableImportValidationFailed' as const;
  readonly failure: VariableImportValidationFailure;

  constructor(failure: VariableImportValidationFailure) {
    const frozenFailure = deepFreezePersistedData(structuredClone(failure));
    super(`Variable import validation failed: ${failure.kind}`, {
      cause: frozenFailure,
    });
    this.name = 'VariableImportValidationError';
    this.failure = frozenFailure;
  }
}

export function flattenDTCG(json: object, options: FlattenDTCGOptions = {}): FlattenResult {
  preflightDTCGProjections(json, options.setId);
  const variables: Record<string, Variable> = Object.create(null);
  const skipped: ImportSkippedEntry[] = [];
  const migrated: ImportMigratedEntry[] = [];

  function walk(obj: Record<string, unknown>, prefix: string): void {
    for (const [key, val] of Object.entries(obj)) {
      assertValidDtcgPathSegment(key);
      if (key.startsWith('$')) continue;

      if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        const child = val as Record<string, unknown>;
        const path = prefix ? `${prefix}.${key}` : key;

        if (isDTCGEntry(child)) {
          const sourceType = child.$type;

          if (SKIPPED_DTCG_TYPES.has(sourceType)) {
            skipped.push({
              path,
              type: sourceType,
              reason: `'${sourceType}' tokens aren't supported — token skipped on import.`,
            });
            continue;
          }

          if (sourceType === 'composition') {
            const migration = detectCompositionMigration(child.$value);
            if (migration.type === null) {
              const compKeys =
                typeof child.$value === 'object' &&
                child.$value !== null &&
                !Array.isArray(child.$value)
                  ? Object.keys(child.$value as Record<string, unknown>).join(', ')
                  : '';
              const fallbackReason = compKeys
                ? `Composition with keys [${compKeys}] doesn't match typography/border/boxShadow — token skipped.`
                : `Empty or invalid composition — token skipped.`;
              skipped.push({
                path,
                type: 'composition',
                reason: migration.reason ?? fallbackReason,
              });
              continue;
            }

            const value = parseVariableValue(child.$value, migration.type);
            const variable: Variable = {
              name: key,
              type: migration.type,
              value,
            };
            if (typeof child.$description === 'string') variable.description = child.$description;
            variables[path] = variable;
            migrated.push({
              path,
              fromType: 'composition',
              toType: migration.type,
            });
            continue;
          }

          const type = dtcgToInternalType(sourceType);

          if (sourceType === 'shadow') {
            migrated.push({ path, fromType: 'shadow', toType: 'boxShadow' });
          }

          let value: AnyVariableValue;
          if (type === 'color') {
            const modify = extractModify(child.$extensions);
            const baseToken = parseVariableValue(
              child.$value,
              'color',
            ) as PrimitiveVariableValue<'color'>;
            if (modify) {
              const modifier = modifyToColorModifier(modify);
              if (modifier) {
                value = { ...baseToken, modifier };
              } else {
                value = baseToken;
              }
            } else {
              value = baseToken;
            }
          } else {
            value = parseVariableValue(child.$value, type);
          }

          const variable: Variable = { name: key, type, value };

          if (typeof child.$description === 'string') {
            variable.description = child.$description;
          }

          const scopes = child.$extensions && (child.$extensions as Record<string, unknown>).scopes;
          if (Array.isArray(scopes)) {
            // Raw DTCG extensions are validated by preparePersistedVariableRecord
            // before the import plan can perform any write.
            variable.scopes = scopes as VariableScope[];
          }

          variables[path] = variable;
        } else {
          walk(child, path);
        }
      }
    }
  }

  walk(json as Record<string, unknown>, '');
  return { variables, report: { skipped, migrated } };
}

function preflightDTCGProjections(json: object, setId: string | undefined): void {
  const byPath = new Map<string, string[][]>();
  const visit = (value: Record<string, unknown>, sourcePrefix: readonly string[]): void => {
    for (const [key, childValue] of Object.entries(value)) {
      assertValidDtcgPathSegment(key);
      if (
        key.startsWith('$') ||
        childValue === null ||
        typeof childValue !== 'object' ||
        Array.isArray(childValue)
      ) {
        continue;
      }
      const child = childValue as Record<string, unknown>;
      const sourceProjection = [...sourcePrefix, key];
      if (isDTCGEntry(child)) {
        const path = sourceProjection.join('.');
        const projections = byPath.get(path) ?? [];
        projections.push(sourceProjection);
        byPath.set(path, projections);
      } else {
        visit(child, sourceProjection);
      }
    }
  };
  visit(json as Record<string, unknown>, []);
  for (const path of [...byPath.keys()].sort(compareStrings)) {
    const projections = byPath.get(path)!;
    if (projections.length < 2) continue;
    projections.sort(compareSourceProjections);
    throw new VariableImportConflictError(
      'PathProjectionConflict',
      setId,
      path,
      Object.freeze(projections.map((projection) => Object.freeze([...projection]))),
    );
  }
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareSourceProjections(left: readonly string[], right: readonly string[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const compared = compareStrings(left[index]!, right[index]!);
    if (compared !== 0) return compared;
  }
  return left.length - right.length;
}

// --- unflattenToJSON ---

export function unflattenToJSON(variables: Record<string, Variable>): object {
  const entries = Object.entries(variables).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  preflightExportPaths(entries.map(([path]) => path));
  const root: Record<string, unknown> = Object.create(null);

  for (const [path, variable] of entries) {
    const parts = path.split('.');
    let current = root;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      if (!Object.prototype.hasOwnProperty.call(current, part)) {
        current[part] = Object.create(null);
      }
      current = current[part] as Record<string, unknown>;
    }

    const entry: Record<string, unknown> = Object.create(null);
    entry.$value = serializeVariableValue(variable.value, variable.type);
    entry.$type = internalToDtcgType(variable.type);

    if (variable.description) {
      entry.$description = variable.description;
    }

    const extensions: Record<string, unknown> = Object.create(null);
    if (variable.scopes && variable.scopes.length > 0) {
      extensions.scopes = variableScopesForExport(variable.scopes);
    }

    // Emit color modifier under the DTCG color-modify extension.
    const tok = variable.value as Record<string, unknown>;
    if (variable.type === 'color' && tok.modifier) {
      const mod = tok.modifier as ColorModifier;
      extensions[COLOR_MODIFY_EXTENSION_KEY] = {
        modify: colorModifierToModify(mod),
      };
    }

    if (Object.keys(extensions).length > 0) {
      entry.$extensions = extensions;
    }

    const lastPart = parts[parts.length - 1]!;
    current[lastPart] = entry;
  }

  return root;
}

interface ExportPathNode {
  token: boolean;
  readonly children: Map<string, ExportPathNode>;
}

function preflightExportPaths(paths: readonly string[]): void {
  const root: ExportPathNode = { token: false, children: new Map() };
  for (const path of paths) {
    let node = root;
    for (const segment of path.split('.')) {
      assertValidDtcgPathSegment(segment);
      if (node.token) throw new VariableExportConflictError('TokenGroupConflict');
      let child = node.children.get(segment);
      if (!child) {
        child = { token: false, children: new Map() };
        node.children.set(segment, child);
      }
      node = child;
    }
    if (node.token) throw new VariableExportConflictError('ExactPathConflict');
    if (node.children.size > 0) throw new VariableExportConflictError('TokenGroupConflict');
    node.token = true;
  }
}

// --- VariableStore serialization ---

export function serializeVariableStore(store: VariableStore): SerializedVariableStore {
  const nameConflict = store
    .getNameConflicts()
    .find((conflict) => conflict.kind === 'VariableNameConflict');
  if (nameConflict) {
    throw new VariableExportConflictError(nameConflict.kind);
  }
  const locationConflicts = store.getVariableLocationConflicts();
  if (locationConflicts.length > 0) {
    throw new VariableExportConflictError('VariableLocationConflict');
  }
  const sets: SerializedVariableStore['sets'] = Object.create(null);
  for (const [id, set] of [...store.getSets()].sort(([left], [right]) =>
    compareStrings(left, right),
  )) {
    const variablesByPath: Record<string, Variable> = Object.create(null);
    for (const variable of Object.values(set.variables)) {
      const path = variable.path ?? variable.name;
      variablesByPath[path] = variable;
    }
    sets[id] = {
      name: set.name,
      variables: unflattenToJSON(variablesByPath),
    };
  }

  const modes: SerializedVariableStore['modes'] = Object.create(null);
  for (const [id, mode] of [...store.getVariableModes()].sort(([left], [right]) =>
    compareStrings(left, right),
  )) {
    modes[id] = structuredClone(mode);
  }

  const collections: SerializedVariableStore['collections'] = Object.create(null);
  for (const [id, collection] of [...store.getVariableCollections()].sort(([left], [right]) =>
    compareStrings(left, right),
  )) {
    collections[id] = structuredClone(collection);
  }

  const activeModes: Record<string, string> = Object.create(null);
  for (const [collectionId, modeId] of [...store.getActiveVariableModes()].sort(([left], [right]) =>
    compareStrings(left, right),
  )) {
    activeModes[collectionId] = modeId;
  }

  const setStatuses: Record<string, SetStatus> = Object.create(null);
  for (const setId of [...store.getSets().keys()].sort(compareStrings)) {
    setStatuses[setId] = store.getSetStatus(setId);
  }

  const result: SerializedVariableStore = {
    sets,
    modes,
    collections,
    activeModes,
    setStatuses,
  };
  const baseFontSize = store.getBaseFontSize();
  if (baseFontSize !== 16) {
    result.metadata = { baseFontSize };
  }
  return result;
}

/**
 * Apply a `SerializedVariableStore` payload into the provided store.
 */
export function deserializeIntoVariableStore(
  store: VariableStore,
  data: SerializedVariableStore,
): ImportReport {
  assertSerializedContainerShape(data);
  assertValidImportedIdentityStrings(data);
  const report: ImportReport = { skipped: [], migrated: [] };
  const preparedSets: VariableSet[] = [];
  const preparedCollections = Object.values(data.collections)
    .filter((collection) => !store.getVariableCollections().has(collection.id))
    .map((collection) => prepareVariableCollection(collection));
  const preparedModes = Object.values(data.modes)
    .filter((mode) => !store.getVariableModes().has(mode.id))
    .map((mode) => prepareVariableMode(mode));
  const flattenedSets = Object.entries(data.sets)
    .filter(([id]) => !store.getSets().has(id))
    .map(([id, setData]) => {
      assertValidImportedName(setData.name);
      return {
        id,
        setData,
        flat: flattenDTCG(setData.variables, { setId: id }),
      };
    });
  const allocatedIds = store.allocateVariableIdentities(
    flattenedSets.reduce((total, item) => total + Object.keys(item.flat.variables).length, 0),
  );
  let allocatedIndex = 0;

  for (const { id, setData, flat } of flattenedSets) {
    const variables: Record<string, Variable> = Object.create(null);
    for (const [path, variable] of Object.entries(flat.variables)) {
      assertValidImportedPath(path);
      const variableId = allocatedIds[allocatedIndex++]!;
      const candidate = {
        ...specializeDTCGDimension(variable),
        id: variableId,
        setId: id,
        path,
        name: path,
      };
      variables[variableId] = preparePersistedVariableRecord(candidate, id);
    }
    const set: VariableSet = { id, name: setData.name, variables };
    preparedSets.push(set);
    report.skipped.push(...flat.report.skipped);
    report.migrated.push(...flat.report.migrated);
  }

  for (const collection of preparedCollections) assertValidImportedName(collection.name);
  for (const mode of preparedModes) {
    assertValidImportedName(mode.name);
    assertValidImportedName(mode.group);
  }

  const plan = preflightCompleteImportPlan(
    store,
    preparedSets,
    preparedCollections,
    preparedModes,
    data.activeModes,
    data.setStatuses,
    data.metadata?.baseFontSize,
  );
  store.restoreImportPlan(plan);

  return report;
}

function assertValidImportedIdentityStrings(data: SerializedVariableStore): void {
  for (const setId of Object.keys(data.sets)) {
    assertValidIdentityString(setId, 'sets.id');
  }
  for (const [recordId, collection] of Object.entries(data.collections)) {
    assertValidIdentityString(recordId, 'collections.recordId');
    assertMatchingIdentityString(collection.id, recordId, 'collections.id');
    if (!Array.isArray(collection.modeIds))
      invalidRelation('collection.modeIds', collection.modeIds);
    for (const modeId of collection.modeIds) {
      assertValidIdentityString(modeId, 'collection.modeIds');
    }
  }
  for (const [recordId, mode] of Object.entries(data.modes)) {
    assertValidIdentityString(recordId, 'modes.recordId');
    assertMatchingIdentityString(mode.id, recordId, 'modes.id');
    if (!Array.isArray(mode.selectedSets)) invalidRelation('mode.selectedSets', mode.selectedSets);
    for (const selected of mode.selectedSets) {
      assertValidIdentityString(selected.setId, 'mode.selectedSets');
    }
  }
  for (const [collectionId, modeId] of Object.entries(data.activeModes)) {
    assertValidIdentityString(collectionId, 'activeModes.collection');
    assertValidIdentityString(modeId, 'activeModes.mode');
  }
  for (const setId of Object.keys(data.setStatuses ?? {})) {
    assertValidIdentityString(setId, 'setStatuses.setId');
  }
}

function assertValidImportedName(name: unknown): void {
  const validation = validateName(name);
  if (!validation.ok) {
    throw new VariableImportValidationError({
      kind: 'InvalidName',
      name: String(name),
      validationError: validation.reason,
    });
  }
}

function assertValidImportedPath(path: unknown): void {
  const validation = validateVariablePath(path);
  if (!validation.ok) {
    throw new VariableImportValidationError({
      kind: 'InvalidName',
      name: String(path),
      validationError: validation.reason,
    });
  }
}

function assertSerializedContainerShape(data: unknown): asserts data is SerializedVariableStore {
  if (!isPlainRecord(data)) invalidRelation('import', data);
  const sets = data.sets;
  const collections = data.collections;
  const modes = data.modes;
  const activeModes = data.activeModes;
  if (!isPlainRecord(sets)) invalidRelation('import.sets', sets);
  if (!isPlainRecord(collections)) invalidRelation('import.collections', collections);
  if (!isPlainRecord(modes)) invalidRelation('import.modes', modes);
  if (!isPlainRecord(activeModes)) invalidRelation('import.activeModes', activeModes);
  for (const [id, set] of Object.entries(sets)) {
    if (!isPlainRecord(set)) invalidRelation(`import.sets.${id}`, set);
  }
  for (const [id, collection] of Object.entries(collections)) {
    if (!isPlainRecord(collection)) invalidRelation(`import.collections.${id}`, collection);
  }
  for (const [id, mode] of Object.entries(modes)) {
    if (!isPlainRecord(mode)) invalidRelation(`import.modes.${id}`, mode);
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function invalidRelation(field: string, value: unknown): never {
  throw new VariableDataValidationError({
    reason: 'InvalidRelation',
    field,
    value: String(value),
  });
}

function assertValidDtcgPathSegment(value: string): void {
  if (!isWellFormedUtf16(value)) {
    throw new VariableDataValidationError({
      reason: 'MalformedUtf16',
      field: 'DTCG path segment',
      value,
    });
  }
}

function preflightCompleteImportPlan(
  store: VariableStore,
  sets: readonly VariableSet[],
  collections: readonly VariableCollection[],
  modes: readonly VariableMode[],
  importedActiveModes: Readonly<Record<string, string>>,
  importedSetStatuses: Readonly<Record<string, SetStatus>> | undefined,
  importedBaseFontSize: number | undefined,
): VariableImportPlan {
  const plannedSets = new Map<string, VariableSet>(store.getSets());
  const plannedCollections = new Map(store.getVariableCollections());
  const plannedModes = new Map(store.getVariableModes());
  const incomingSetIds = new Set<string>();

  for (const set of sets) {
    if (plannedSets.has(set.id)) continue;
    plannedSets.set(set.id, set);
    incomingSetIds.add(set.id);
  }
  for (const collection of collections) {
    if (plannedCollections.has(collection.id)) continue;
    plannedCollections.set(collection.id, collection);
  }
  for (const mode of modes) {
    if (plannedModes.has(mode.id)) continue;
    plannedModes.set(mode.id, mode);
  }

  const conflict = deriveNameConflicts({
    sets: plannedSets,
    collections: plannedCollections,
    modes: plannedModes,
  }).find(
    (candidate) => candidate.kind === 'VariableNameConflict' && incomingSetIds.has(candidate.setId),
  );
  if (conflict) throw new VariableImportValidationError({ kind: 'NameConflict', conflict });

  const variableOwners = new Map<string, { readonly setId: string; readonly path: string }>();
  for (const [setId, set] of plannedSets) {
    for (const [rawVariableId, variable] of Object.entries(set.variables)) {
      const variableId = variable.id ?? rawVariableId;
      const path = variable.path ?? variable.name;
      const previous = variableOwners.get(variableId);
      if (previous) {
        throw new VariableImportReferenceError('InvalidReference', 'variable.id', {
          variableId,
          firstSetId: previous.setId,
          firstPath: previous.path,
          setId,
          path,
        });
      }
      variableOwners.set(variableId, { setId, path });
    }
  }

  for (const [collectionId, collection] of plannedCollections) {
    const seenModeIds = new Set<string>();
    for (const modeId of collection.modeIds) {
      if (seenModeIds.has(modeId)) {
        throw new VariableImportReferenceError('InvalidReference', 'collection.modeIds', {
          collectionId,
          modeId,
          reason: 'DuplicateReference',
        });
      }
      seenModeIds.add(modeId);
      if (!plannedModes.has(modeId)) {
        throw new VariableImportReferenceError('MissingReference', 'collection.modeIds', {
          collectionId,
          modeId,
        });
      }
    }
  }

  for (const [modeId, mode] of plannedModes) {
    const seenSetIds = new Set<string>();
    for (const selected of mode.selectedSets) {
      if (seenSetIds.has(selected.setId)) {
        throw new VariableImportReferenceError('InvalidReference', 'mode.selectedSets', {
          modeId,
          setId: selected.setId,
          reason: 'DuplicateReference',
        });
      }
      seenSetIds.add(selected.setId);
      if (!plannedSets.has(selected.setId)) {
        throw new VariableImportReferenceError('MissingReference', 'mode.selectedSets', {
          modeId,
          setId: selected.setId,
        });
      }
      if (!isSetStatus(selected.status)) {
        throw new VariableImportReferenceError('InvalidReference', 'mode.selectedSets', {
          modeId,
          setId: selected.setId,
          status: String(selected.status),
        });
      }
    }
  }

  const plannedActiveModes = new Map(store.getActiveVariableModes());
  for (const [collectionId, modeId] of Object.entries(importedActiveModes)) {
    plannedActiveModes.set(collectionId, modeId);
  }
  for (const [collectionId, modeId] of plannedActiveModes) {
    const collection = plannedCollections.get(collectionId);
    if (!collection) {
      throw new VariableImportReferenceError('MissingReference', 'activeModes.collection', {
        collectionId,
        modeId,
      });
    }
    if (!plannedModes.has(modeId)) {
      throw new VariableImportReferenceError('MissingReference', 'activeModes.mode', {
        collectionId,
        modeId,
      });
    }
    if (!collection.modeIds.includes(modeId)) {
      throw new VariableImportReferenceError('InvalidReference', 'activeModes.membership', {
        collectionId,
        modeId,
      });
    }
  }

  const plannedSetStatuses = new Map<string, SetStatus>();
  for (const setId of plannedSets.keys()) plannedSetStatuses.set(setId, store.getSetStatus(setId));
  if (importedSetStatuses) {
    for (const [setId, status] of Object.entries(importedSetStatuses)) {
      if (!plannedSets.has(setId)) {
        throw new VariableImportReferenceError('MissingReference', 'setStatuses', { setId });
      }
      if (!isSetStatus(status)) {
        throw new VariableImportReferenceError('InvalidReference', 'setStatuses', {
          setId,
          status: String(status),
        });
      }
      plannedSetStatuses.set(setId, status);
    }
  } else if (Object.keys(importedActiveModes).length > 0) {
    for (const setId of plannedSets.keys()) plannedSetStatuses.set(setId, 'disabled');
    for (const modeId of plannedActiveModes.values()) {
      for (const selected of plannedModes.get(modeId)!.selectedSets) {
        plannedSetStatuses.set(selected.setId, selected.status);
      }
    }
  }

  const baseFontSize = importedBaseFontSize ?? store.getBaseFontSize();
  if (!Number.isFinite(baseFontSize) || baseFontSize <= 0) {
    throw new VariableImportReferenceError('InvalidReference', 'metadata.baseFontSize', {
      value: String(baseFontSize),
    });
  }

  return {
    sets,
    collections,
    modes,
    activeModes: plannedActiveModes,
    setStatuses: plannedSetStatuses,
    baseFontSize,
  };
}
