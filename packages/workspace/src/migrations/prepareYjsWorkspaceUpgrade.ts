import * as Y from 'yjs';
import { assertHydratedWorkspaceSchema } from '../design-document/hydratedWorkspaceSchema';
import {
  META,
  META_STORE_VERSION,
  META_WORKSPACE_ID,
  isMapCompatibleHydratedRoot,
} from '../design-document/workspaceRoots';
import { WorkspaceSchemaVersionError } from '../design-document/workspaceSchema';
import { migrateDocument } from './migrateDocument';
import { planMigration } from './planMigration';
import { WORKSPACE_YJS_MIGRATIONS } from './registry';

function metadata(doc: Y.Doc): Y.Map<unknown> | null {
  const raw = doc.share.get(META);
  if (!raw || !isMapCompatibleHydratedRoot(raw)) return null;
  const meta = raw instanceof Y.Map ? raw : doc.getMap<unknown>(META);
  return typeof meta.get(META_WORKSPACE_ID) === 'string' ? meta : null;
}

/** Resource-only and fresh documents have no document schema to upgrade. */
export function needsYjsWorkspaceUpgrade(doc: Y.Doc): boolean {
  const meta = metadata(doc);
  if (!meta) return false;
  const version = meta.get(META_STORE_VERSION);
  if (
    typeof version !== 'number' ||
    version < WORKSPACE_YJS_MIGRATIONS.minimumVersion ||
    version > WORKSPACE_YJS_MIGRATIONS.currentVersion
  )
    throw new WorkspaceSchemaVersionError(version);
  return planMigration(version, WORKSPACE_YJS_MIGRATIONS).length > 0;
}

function assertComplete(doc: Y.Doc): void {
  if (doc.store.pendingStructs || doc.store.pendingDs)
    throw new Error('Cannot migrate an incomplete Yjs document');
}

/** Prepare a causal delta in isolation; storage must publish before admission. */
export function prepareYjsWorkspaceUpgrade(doc: Y.Doc): {
  snapshot: Uint8Array;
  update: Uint8Array;
  fromVersion: number;
  toVersion: number;
  appliedMigrationIds: readonly string[];
} | null {
  if (!needsYjsWorkspaceUpgrade(doc)) return null;
  assertComplete(doc);
  const identity = metadata(doc)!.get(META_WORKSPACE_ID);
  const sourceVector = Y.encodeStateVector(doc);
  const migrated = migrateDocument(
    Y.encodeStateAsUpdate(doc),
    WORKSPACE_YJS_MIGRATIONS,
    {
      readVersion(bytes) {
        const reader = new Y.Doc();
        try {
          Y.applyUpdate(reader, bytes);
          assertComplete(reader);
          return Number(metadata(reader)?.get(META_STORE_VERSION));
        } finally {
          reader.destroy();
        }
      },
    },
  );
  const target = new Y.Doc();
  try {
    Y.applyUpdate(target, migrated.bytes);
    assertComplete(target);
    assertHydratedWorkspaceSchema(target);
    if (metadata(target)?.get(META_WORKSPACE_ID) !== identity)
      throw new Error('Document migration changed workspace identity');
    const targetVector = Y.decodeStateVector(Y.encodeStateVector(target));
    for (const [client, clock] of Y.decodeStateVector(sourceVector)) {
      if ((targetVector.get(client) ?? 0) < clock)
        throw new Error('Document migration discarded Yjs causal history');
    }
    return {
      snapshot: migrated.bytes,
      update: Y.encodeStateAsUpdate(target, sourceVector),
      fromVersion: migrated.fromVersion,
      toVersion: migrated.toVersion,
      appliedMigrationIds: migrated.appliedMigrationIds,
    };
  } finally {
    target.destroy();
  }
}
