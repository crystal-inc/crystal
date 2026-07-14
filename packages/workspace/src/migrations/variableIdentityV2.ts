import * as Y from 'yjs';
import {
  deriveLegacyVariableId,
  decodePersistedVariableRecord,
  encodeLegacyVariableIdentityInput,
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
  type VariableId,
  type Variable,
  VAR_DESCRIPTION,
  VAR_PATH,
  VAR_SCOPES,
  VAR_TYPE,
  VAR_VALUE,
} from '@repo/engine/variables';

const META = 'meta';
const SETS = 'sets';
const META_STORE_VERSION = 'storeVersion';
export const CURRENT_WORKSPACE_STORE_VERSION = 2 as const;
const LEGACY_WORKSPACE_STORE_VERSION = 1 as const;
const MIGRATION_ORIGIN = { kind: 'workspace-migration', version: 2 } as const;

export class WorkspaceSchemaVersionError extends Error {
  readonly code = 'UnsupportedWorkspaceStoreVersion' as const;
  readonly version: unknown;

  constructor(version: unknown) {
    super(`Unsupported workspace store version: ${String(version)}`);
    this.version = version;
    this.name = 'WorkspaceSchemaVersionError';
  }
}

export class VariableIdentityMigrationError extends Error {
  readonly code = 'VariableIdentityMigrationFailed' as const;

  constructor(message: string) {
    super(message);
    this.name = 'VariableIdentityMigrationError';
  }
}

export class WorkspaceMigrationConcurrentModificationError extends Error {
  readonly code = 'WorkspaceMigrationConcurrentModification' as const;

  constructor() {
    super('Workspace changed while variable migration was being prepared');
    this.name = 'WorkspaceMigrationConcurrentModificationError';
  }
}

export type WorkspaceMigrationLimitKind =
  | 'sets'
  | 'variables'
  | 'utf8Bytes'
  | 'valueNodes'
  | 'depth';

export interface WorkspaceMigrationLimits {
  readonly maxSets: number;
  readonly maxVariables: number;
  readonly maxUtf8Bytes: number;
  readonly maxValueNodes: number;
  readonly maxValueDepth: number;
  readonly digestConcurrency: number;
}

/** Generous document-level ceilings that bound hostile hydration work. */
export const WORKSPACE_MIGRATION_LIMITS: WorkspaceMigrationLimits = Object.freeze({
  maxSets: 10_000,
  maxVariables: 100_000,
  maxUtf8Bytes: 64 * 1024 * 1024,
  maxValueNodes: 1_000_000,
  maxValueDepth: 64,
  digestConcurrency: 4,
});

export class WorkspaceMigrationLimitError extends Error {
  readonly code = 'WorkspaceMigrationLimitExceeded' as const;
  readonly kind: WorkspaceMigrationLimitKind;

  constructor(kind: WorkspaceMigrationLimitKind) {
    super(`Workspace migration limit exceeded: ${kind}`);
    this.name = 'WorkspaceMigrationLimitError';
    this.kind = kind;
  }
}

interface MigrationDependencies {
  readonly deriveId?: (setId: string, originalPath: string) => Promise<VariableId>;
  readonly encodeIdentityInput?: (setId: string, originalPath: string) => Uint8Array;
  readonly limits?: Partial<WorkspaceMigrationLimits>;
}

interface MigrationEntry {
  readonly setId: string;
  readonly set: Y.Map<unknown>;
  readonly originalKey: string;
  readonly path: string;
  readonly variable: Y.Map<unknown>;
  readonly alreadyPrepared: boolean;
  readonly decoded: Variable;
}

interface ValidatedSet {
  readonly setId: string;
  readonly set: Y.Map<unknown>;
  readonly variables: Y.Map<unknown>;
}

interface PreparedVariable {
  readonly variableId: VariableId;
  readonly fields: readonly (readonly [string, unknown])[];
}

interface PreparedSet {
  readonly setId: string;
  readonly set: Y.Map<unknown>;
  readonly variables: readonly PreparedVariable[];
  readonly replacement: Y.Map<Y.Map<unknown>>;
}

const SUPPORTED_SET_FIELDS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_INDEX,
  SYS_VERSION,
  SET_VARIABLES,
]);

/**
 * Sole v1 path-key decoder. All async identity work and validation completes
 * before the one synchronous Yjs transaction changes data and storeVersion.
 */
export async function migrateVariableIdentityV2(
  doc: Y.Doc,
  dependencies: MigrationDependencies = {},
): Promise<void> {
  let mutationEpoch = 0;
  const recordTransaction = () => { mutationEpoch += 1; };
  doc.on('afterTransaction', recordTransaction);
  const plannedFromMutationEpoch = mutationEpoch;
  try {
    await migrateVariableIdentityV2Observed(
      doc,
      dependencies,
      () => mutationEpoch,
      plannedFromMutationEpoch,
    );
  } finally {
    doc.off('afterTransaction', recordTransaction);
  }
}

async function migrateVariableIdentityV2Observed(
  doc: Y.Doc,
  dependencies: MigrationDependencies,
  getMutationEpoch: () => number,
  plannedFromMutationEpoch: number,
): Promise<void> {
  const meta = inspectRootMap(doc, META);
  if (!meta) throw new WorkspaceSchemaVersionError('missing meta root');
  const version = meta.get(META_STORE_VERSION);
  if (
    version !== CURRENT_WORKSPACE_STORE_VERSION
    && version !== LEGACY_WORKSPACE_STORE_VERSION
  ) {
    throw new WorkspaceSchemaVersionError(version);
  }

  const limits = resolveLimits(dependencies.limits);
  const budget = new MigrationBudget(limits);
  const plannedFromStateVector = version === LEGACY_WORKSPACE_STORE_VERSION
    ? Y.encodeStateVector(doc)
    : undefined;

  const sets = inspectRootMap(doc, SETS);
  const validatedSets = validateSetMetadata(sets, budget);
  const entries = enumerateEntries(
    validatedSets,
    budget,
    version === CURRENT_WORKSPACE_STORE_VERSION,
  );
  if (version === CURRENT_WORKSPACE_STORE_VERSION) {
    for (const entry of entries) {
      if (!entry.alreadyPrepared) {
        throw new VariableIdentityMigrationError('legacy path-keyed variable in v2 workspace');
      }
      decodePersistedVariableRecord(entry.variable, {
        setId: entry.setId,
        variableId: entry.originalKey,
      });
    }
    return;
  }

  const deriveId = dependencies.deriveId ?? deriveLegacyVariableId;
  const encodeIdentityInput = dependencies.encodeIdentityInput ?? encodeLegacyVariableIdentityInput;
  const preparedBySet = new Map<string, {
    readonly set: Y.Map<unknown>;
    readonly variables: PreparedVariable[];
  }>();
  const sourcesById = new Map<VariableId, Uint8Array>();

  const plannedEntries = await mapWithConcurrency(
    entries,
    limits.digestConcurrency,
    async (entry) => ({
      entry,
      sourceBytes: encodeIdentityInput(entry.setId, entry.path),
      variableId: await deriveId(entry.setId, entry.path),
    }),
  );

  for (const { entry, sourceBytes, variableId } of plannedEntries) {
    const priorSource = sourcesById.get(variableId);
    if (priorSource && !equalBytes(priorSource, sourceBytes)) {
      throw new VariableIdentityMigrationError(
        `derived variable ID collision for ${variableId}`,
      );
    }
    if (priorSource) {
      throw new VariableIdentityMigrationError(
        `unsafe duplicate legacy variable source for ${entry.setId}/${entry.path}`,
      );
    }
    sourcesById.set(variableId, sourceBytes);

    if (entry.alreadyPrepared && entry.originalKey !== variableId) {
      throw new VariableIdentityMigrationError(
        `unsafe partially migrated variable ${entry.setId}/${entry.originalKey}`,
      );
    }

    const preparedSet = preparedBySet.get(entry.setId) ?? {
      set: entry.set,
      variables: [],
    };
    preparedSet.variables.push({
      variableId,
      fields: materializeVariableFields(entry),
    });
    preparedBySet.set(entry.setId, preparedSet);
  }

  const preparedSets = prepareCompleteReplacementMaps(preparedBySet);
  preflightReplacementMaps(preparedSets);

  if (
    getMutationEpoch() !== plannedFromMutationEpoch
    || meta.get(META_STORE_VERSION) !== version
    || plannedFromStateVector === undefined
    || !equalBytes(Y.encodeStateVector(doc), plannedFromStateVector)
  ) {
    throw new WorkspaceMigrationConcurrentModificationError();
  }

  doc.transact(() => {
    for (const preparedSet of preparedSets) {
      preparedSet.set.set(SET_VARIABLES, preparedSet.replacement);
    }
    meta.set(META_STORE_VERSION, CURRENT_WORKSPACE_STORE_VERSION);
  }, MIGRATION_ORIGIN);
}

function inspectRootMap(doc: Y.Doc, name: string): Y.Map<unknown> | undefined {
  const root = doc.share.get(name);
  if (root === undefined) return undefined;
  if (!(root instanceof Y.Map)) {
    throw new WorkspaceSchemaVersionError(`invalid ${name} root type`);
  }
  return root;
}

function validateSetMetadata(
  sets: Y.Map<unknown> | undefined,
  budget: MigrationBudget,
): ValidatedSet[] {
  if (!sets) return [];
  const validated: ValidatedSet[] = [];
  for (const [outerSetId, value] of [...sets].sort(([a], [b]) => compareStrings(a, b))) {
    budget.addSet();
    if (!(value instanceof Y.Map)) {
      throw new VariableIdentityMigrationError(`invalid variable set ${outerSetId}`);
    }
    for (const key of value.keys()) {
      if (!SUPPORTED_SET_FIELDS.has(key)) {
        throw new VariableIdentityMigrationError(
          `unsupported variable set field ${outerSetId}/${key}`,
        );
      }
    }
    const persistedSetId = value.get(SYS_ID);
    if (typeof persistedSetId !== 'string') {
      throw new VariableIdentityMigrationError(`invalid variable set id ${outerSetId}`);
    }
    if (persistedSetId !== outerSetId) {
      throw new VariableIdentityMigrationError(`mismatched variable set id ${outerSetId}`);
    }
    budget.addString(persistedSetId);
    // Validate the complete canonical identity framing even for an empty set,
    // before any async digest planning can begin.
    encodeLegacyVariableIdentityInput(persistedSetId, '');
    const persistedName = value.get(SYS_NAME);
    if (typeof persistedName !== 'string') {
      throw new VariableIdentityMigrationError(`invalid variable set name ${outerSetId}`);
    }
    budget.addString(persistedName);
    const persistedIndex = value.get(SYS_INDEX);
    if (typeof persistedIndex !== 'string') {
      throw new VariableIdentityMigrationError(`invalid variable set index ${outerSetId}`);
    }
    budget.addString(persistedIndex);
    if (value.get(SYS_VERSION) !== 1) {
      throw new VariableIdentityMigrationError(`invalid variable set version ${outerSetId}`);
    }
    const variables = value.get(SET_VARIABLES);
    if (!(variables instanceof Y.Map)) {
      throw new VariableIdentityMigrationError(`invalid variables map for set ${outerSetId}`);
    }
    validated.push({ setId: persistedSetId, set: value, variables });
  }
  return validated;
}

function enumerateEntries(
  validatedSets: readonly ValidatedSet[],
  budget: MigrationBudget,
  requireCanonical: boolean,
): MigrationEntry[] {
  const entries: MigrationEntry[] = [];
  for (const { setId, set, variables } of validatedSets) {
    for (const [key, variable] of [...variables].sort(([a], [b]) => compareStrings(a, b))) {
      budget.addVariable();
      if (!(variable instanceof Y.Map)) {
        throw new VariableIdentityMigrationError(`invalid variable record ${setId}/${key}`);
      }
      const persistedPath = variable.get(VAR_PATH);
      if (persistedPath !== undefined && typeof persistedPath !== 'string') {
        throw new VariableIdentityMigrationError(`invalid variable path ${setId}/${key}`);
      }
      const path = persistedPath === undefined ? key : persistedPath;
      const alreadyPrepared = persistedPath !== undefined;
      const decoded = decodePersistedVariableRecord(variable, {
        setId,
        variableId: requireCanonical || alreadyPrepared ? key : undefined,
        fallbackPath: path,
        budget,
      });
      entries.push({
        setId,
        set,
        originalKey: key,
        path,
        variable,
        alreadyPrepared,
        decoded,
      });
    }
  }
  return entries;
}

function materializeVariableFields(entry: MigrationEntry): readonly (readonly [string, unknown])[] {
  const variable = entry.decoded;

  const fields: Array<readonly [string, unknown]> = [
    [VAR_PATH, variable.path],
    [VAR_TYPE, variable.type],
    [VAR_VALUE, variable.value],
  ];
  if (variable.description !== undefined) fields.push([VAR_DESCRIPTION, variable.description]);
  if (variable.scopes !== undefined) fields.push([VAR_SCOPES, variable.scopes]);
  return fields;
}

class MigrationBudget {
  private sets = 0;
  private variables = 0;
  private utf8Bytes = 0;
  private valueNodes = 0;
  private readonly limits: WorkspaceMigrationLimits;

  constructor(limits: WorkspaceMigrationLimits) {
    this.limits = limits;
  }

  addSet(): void {
    this.sets += 1;
    if (this.sets > this.limits.maxSets) throw new WorkspaceMigrationLimitError('sets');
  }

  addVariable(): void {
    this.variables += 1;
    if (this.variables > this.limits.maxVariables) {
      throw new WorkspaceMigrationLimitError('variables');
    }
  }

  addString(value: string): void {
    this.addUtf8Bytes(new TextEncoder().encode(value).byteLength);
  }

  addUtf8Bytes(bytes: number): void {
    this.utf8Bytes += bytes;
    if (this.utf8Bytes > this.limits.maxUtf8Bytes) {
      throw new WorkspaceMigrationLimitError('utf8Bytes');
    }
  }

  visitValueNode(depth: number): void {
    if (depth > this.limits.maxValueDepth) throw new WorkspaceMigrationLimitError('depth');
    this.valueNodes += 1;
    if (this.valueNodes > this.limits.maxValueNodes) {
      throw new WorkspaceMigrationLimitError('valueNodes');
    }
  }
}

function resolveLimits(overrides: Partial<WorkspaceMigrationLimits> | undefined): WorkspaceMigrationLimits {
  const resolved = { ...WORKSPACE_MIGRATION_LIMITS, ...overrides };
  for (const field of Object.keys(WORKSPACE_MIGRATION_LIMITS) as Array<keyof WorkspaceMigrationLimits>) {
    const value = resolved[field];
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new TypeError('Workspace migration limits must be positive safe integers');
    }
    if (value > WORKSPACE_MIGRATION_LIMITS[field]) {
      throw new TypeError(`Workspace migration ${field} exceeds the production bound`);
    }
  }
  return resolved;
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  map: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (nextIndex < values.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await map(values[index]!, index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function prepareCompleteReplacementMaps(
  preparedBySet: ReadonlyMap<string, {
    readonly set: Y.Map<unknown>;
    readonly variables: readonly PreparedVariable[];
  }>,
): PreparedSet[] {
  const preparedSets: PreparedSet[] = [];
  for (const [setId, prepared] of [...preparedBySet].sort(([a], [b]) => compareStrings(a, b))) {
    const ids = new Set(prepared.variables.map((variable) => variable.variableId));
    if (ids.size !== prepared.variables.length) {
      throw new VariableIdentityMigrationError(`non-unique final variable IDs in set ${setId}`);
    }
    const sortedVariables = [...prepared.variables].sort((a, b) => (
      compareStrings(a.variableId, b.variableId)
    ));
    preparedSets.push({
      setId,
      set: prepared.set,
      variables: sortedVariables,
      replacement: buildDetachedVariablesMap(sortedVariables),
    });
  }
  return preparedSets;
}

function buildDetachedVariablesMap(
  variables: readonly PreparedVariable[],
): Y.Map<Y.Map<unknown>> {
  const result = new Y.Map<Y.Map<unknown>>();
  for (const variable of variables) {
    const record = new Y.Map<unknown>();
    for (const [key, value] of variable.fields) {
      record.set(key, value);
    }
    result.set(variable.variableId, record);
  }
  return result;
}

function preflightReplacementMaps(preparedSets: readonly PreparedSet[]): void {
  const preflight = new Y.Doc();
  const root = preflight.getMap<Y.Map<Y.Map<unknown>>>('preflight');
  try {
    for (const preparedSet of preparedSets) {
      root.set(preparedSet.setId, buildDetachedVariablesMap(preparedSet.variables));
    }
  } catch {
    throw new VariableIdentityMigrationError('variable migration preflight failed');
  } finally {
    preflight.destroy();
  }
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  return left.every((value, index) => value === right[index]);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
