import * as Y from 'yjs';
import {
  encodeKeyedValue,
  WORKSPACE_STORE_DB_SUFFIXES,
} from '@repo/workspace/persistence';
import { WorkspaceDoc } from '@repo/workspace';
export const LEGACY_CATALOG = 'designer-workspace-catalog-v1';
export interface LegacyDocumentRevision {
  readonly database: string;
  readonly streamId: string;
  readonly revision: string;
}
export interface LegacyLibraryManifest {
  readonly version: 1;
  readonly catalogId: typeof LEGACY_CATALOG;
  readonly sourceId: string;
  readonly sourceIdentity: string | null;
  readonly revision: string;
  readonly documents: readonly LegacyDocumentRevision[];
}
export async function digestBytes(bytes: Uint8Array): Promise<string> {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
export async function digestRecord(value: unknown) {
  return digestBytes(new TextEncoder().encode(JSON.stringify(value)));
}
export async function readLegacyDocument(database: string) {
  if (database !== LEGACY_CATALOG) {
    const names = new Set(
      (await indexedDB.databases()).map((entry) => entry.name),
    );
    if (
      Object.values(WORKSPACE_STORE_DB_SUFFIXES).some((suffix) =>
        names.has(database + suffix),
      )
    )
      throw new Error(
        'Older local file has a compact or unsupported storage format. Export it from the previous version before importing.',
      );
  }
  const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = indexedDB.open(database);
    let absent = false;
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction!.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      if (absent) resolve(null);
      else reject(request.error);
    };
  });
  if (!db) return null;
  try {
    if (
      !db.objectStoreNames.contains('updates') ||
      !db.objectStoreNames.contains('custom')
    )
      throw new Error('Older local file has an unsupported format');
    const { updates, keys, values } = await new Promise<{
      updates: unknown[];
      keys: IDBValidKey[];
      values: unknown[];
    }>((resolve, reject) => {
      const tx = db.transaction(['updates', 'custom'], 'readonly');
      const updates = tx.objectStore('updates').getAll();
      const keys = tx.objectStore('custom').getAllKeys();
      const values = tx.objectStore('custom').getAll();
      tx.oncomplete = () =>
        resolve({
          updates: updates.result,
          keys: keys.result,
          values: values.result,
        });
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
    const doc = new Y.Doc();
    try {
      for (const update of updates) {
        if (!(update instanceof Uint8Array))
          throw new Error('Older local file has invalid data');
        Y.applyUpdate(doc, update);
      }
      if (doc.store.pendingStructs || doc.store.pendingDs)
        throw new Error('Older local file is incomplete');
      const bytes = Y.encodeStateAsUpdate(doc);
      if (database !== LEGACY_CATALOG) {
        // Validate a detached copy through main's real schema, with cloud IO disabled.
        const copy = await WorkspaceDoc.createEphemeralFromSnapshot(
          {
            workspaceId: database.slice('designer-workspace-'.length),
            revision: 'legacy-inspection',
            update: bytes,
          },
          { imageStore: null },
        );
        try {
          for (const font of copy.getFontMetadata())
            if (!copy.getFont(font.id))
              throw new Error('Older local file has an unavailable font body');
          await copy.captureEmbeddedSnapshot();
        } finally {
          await copy.destroy();
        }
      }
      const custom = keys.map((key, index) => {
        if (typeof key !== 'string')
          throw new Error('Older local file has an unsupported key');
        return { key, value: values[index] };
      });
      const revision = await digestRecord({
        state: await digestBytes(bytes),
        custom: await Promise.all(
          custom.map(async (item) => [
            item.key,
            await digestBytes(encodeKeyedValue(item.value)),
          ]),
        ),
      });
      const identity = doc.getMap('identity').get('userId');
      return {
        bytes,
        custom,
        revision,
        sourceIdentity: typeof identity === 'string' ? identity : null,
        workspaceIds: [...doc.getMap('workspaces').keys()].sort(),
        teamIds: [...doc.getMap('teams').keys()].sort(),
      };
    } finally {
      doc.destroy();
    }
  } finally {
    db.close();
  }
}
export async function inspectLegacyLocalLibrary(): Promise<LegacyLibraryManifest | null> {
  const catalog = await readLegacyDocument(LEGACY_CATALOG);
  if (!catalog) return null;
  const documents: LegacyDocumentRevision[] = [];
  for (const streamId of catalog.workspaceIds) {
    const database = `designer-workspace-${streamId}`;
    const source = await readLegacyDocument(database);
    if (!source)
      throw new Error(
        'An older local file is missing. Open your older files in the previous version before importing.',
      );
    documents.push({ database, streamId, revision: source.revision });
  }
  documents.push({
    database: LEGACY_CATALOG,
    streamId: 'catalog',
    revision: catalog.revision,
  });
  return {
    version: 1,
    catalogId: LEGACY_CATALOG,
    sourceIdentity: catalog.sourceIdentity,
    sourceId: await digestRecord([
      LEGACY_CATALOG,
      catalog.sourceIdentity,
      catalog.teamIds,
    ]),
    revision: await digestRecord(documents),
    documents,
  };
}
