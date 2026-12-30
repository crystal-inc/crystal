/**
 * Shared persistence contracts for `@repo/workspace`: the provider/factory
 * interfaces the `WorkspaceDoc` binds against, the typed failure it raises, and
 * the canonical IndexedDB database-name derivation. Kept separate from the
 * concrete `Persistence` (y-indexeddb) adapter so the lifecycle root can depend
 * on the CONTRACT without pulling in the implementation.
 */

import type * as Y from 'yjs';

export interface WorkspaceWriteReceipt {
  readonly libraryId: string;
  readonly workspaceId: string | null;
  readonly operationId: string;
  readonly sequence: string;
}
export interface WorkspaceWriteStatus {
  readonly phase: 'ready' | 'writing' | 'blocked';
  readonly pendingBytes: number;
  readonly error: Error | null;
}
/** What a stream's journal occupies on disk. */
export interface WorkspaceJournalSize {
  readonly checkpointBytes: number;
  readonly updateCount: number;
  readonly updateBytes: number;
  readonly largestUpdateBytes: number;
}
/** A document that has just replayed a whole durable prefix, before any edit. */
export interface ReplayedCheckpoint {
  readonly streamId: string;
  readonly throughSequence: string;
  readonly size: WorkspaceJournalSize;
  /**
   * The state to store in place of that prefix, or null when the document is
   * not exactly it. Callable only during the offer: the document is editable
   * right after.
   */
  encode(): Uint8Array | null;
}
export interface WorkspaceJournal {
  load(streamId: string): Promise<{
    /** Only the owner that checked the complete durable prefix may opt in. */
    readonly verified?: true;
    checkpoint: Uint8Array | null;
    updates: readonly Uint8Array[];
    sequence: string;
  }>;
  append(input: {
    streamId: string;
    operationId: string;
    update: Uint8Array;
  }): Promise<WorkspaceWriteReceipt>;
  /** One durable migration update, conditional on the exact stream we read. */
  publishMigration(input: {
    streamId: string;
    operationId: string;
    expectedSequence: string;
    update: Uint8Array;
  }): Promise<WorkspaceWriteReceipt>;
  checkpoint(
    streamId: string,
    throughSequence: string,
    snapshot: Uint8Array,
  ): Promise<void>;
  resolveReceipt(operationId: string): Promise<WorkspaceWriteReceipt | null>;
  /** Keep appending this stream while its current write finishes integrating. */
  deferCompaction?(streamId: string): () => void;
  /** The journal decides whether a checkpoint is due, and stores it in the background. */
  offerCheckpoint?(offer: ReplayedCheckpoint): void;
  flush(): Promise<void>;
}
export class WorkspaceWriteError extends Error {
  readonly outcome: 'not-committed' | 'unknown';
  constructor(
    outcome: 'not-committed' | 'unknown',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'WorkspaceWriteError';
    this.outcome = outcome;
  }
}
export interface WorkspaceStorageBinding {
  readonly poolKey: string;
  readonly create: WorkspacePersistenceFactory;
}
export interface WorkspaceCommitPreparation {
  pending(): boolean;
  prepare(mode: 'atomic' | 'direct'): Promise<void>;
}
export interface WorkspacePersistenceProvider {
  /**
   * Transfer, at most once, the updates that together are the document as it is
   * now: the records it was opened from, in order, then what it emitted since.
   */
  takeOpeningRecords?(): readonly Uint8Array[] | null;
  setCommitPreparation?(
    preparation: WorkspaceCommitPreparation | undefined,
  ): void;
  prepareCommit?(mode: 'atomic' | 'direct'): Promise<void>;
  beginImportResources?(): void;
  assertCanCaptureBytes?(bytes: number): void;
  deferCompaction?(): (() => void) | undefined;
  readonly durability: 'browser' | 'disk';
  flush(): Promise<void>;
  beginAtomic(operationId: string): void;
  finishAtomic(
    operationId: string,
    outcome: 'commit' | 'rollback',
  ): Promise<WorkspaceWriteReceipt | null>;
  getSnapshot(): WorkspaceWriteStatus;
  subscribe(listener: () => void): () => void;
  whenSynced(): Promise<void>;
  destroy(): Promise<void>;
}

export type WorkspacePersistenceFactory = (
  dbName: string,
  doc: Y.Doc,
) => WorkspacePersistenceProvider;

export class WorkspacePersistenceError extends Error {
  readonly code = 'WorkspacePersistenceFailed' as const;
  readonly stage: 'construction' | 'synchronization';
  readonly cause: unknown;

  constructor(stage: 'construction' | 'synchronization', cause: unknown) {
    super(`Workspace persistence ${stage} failed`);
    this.name = 'WorkspacePersistenceError';
    this.stage = stage;
    this.cause = cause;
  }
}

/**
 * Canonical IndexedDB database name for a workspace id. Centralised so web
 * consumers that need to directly drop the db (e.g. "delete workspace" UX)
 * don't duplicate the naming convention.
 */
export function workspaceDbName(
  workspaceId: string,
  cacheKey?: string,
): string {
  return cacheKey === undefined
    ? `designer-workspace-${workspaceId}`
    : `designer-acquisition-${JSON.stringify([workspaceId, cacheKey])}`;
}

const ACQUISITION_DB_PREFIX = 'designer-acquisition-';

/**
 * The databases a workspace's stores keep BESIDE its own database, named by
 * appending a suffix to `workspaceDbName(...)`: the compact store's state and
 * its resource Y.Doc. One list, so a name built here is a name parsed here.
 */
export const WORKSPACE_STORE_DB_SUFFIXES = {
  compact: ':compact',
  compactResources: ':compact-resources',
} as const;

/**
 * The workspace and cache key an acquired (server-backed) document's database was named for, or
 * `null` for any other database. The inverse of `workspaceDbName(workspaceId, cacheKey)`, and of
 * the store databases named beside it ({@link WORKSPACE_STORE_DB_SUFFIXES}): a compact copy
 * belongs to the same session as a Yjs one, and is collected by the same rule.
 */
export function parseAcquisitionDbName(
  name: string,
): { readonly workspaceId: string; readonly cacheKey: string } | null {
  if (!name.startsWith(ACQUISITION_DB_PREFIX)) return null;
  let body = name.slice(ACQUISITION_DB_PREFIX.length);
  for (const suffix of Object.values(WORKSPACE_STORE_DB_SUFFIXES))
    if (body.endsWith(suffix)) {
      body = body.slice(0, -suffix.length);
      break;
    }
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    )
      return { workspaceId: parsed[0], cacheKey: parsed[1] };
  } catch {
    // Not a name this module wrote.
  }
  return null;
}
