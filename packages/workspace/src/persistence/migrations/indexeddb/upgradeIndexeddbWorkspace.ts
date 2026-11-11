import * as Y from 'yjs';
import { prepareYjsWorkspaceUpgrade } from '../../../migrations/prepareYjsWorkspaceUpgrade';
import { withBrowserPersistenceMigration } from '../../browserPersistenceMigration';
import {
  META,
  META_WORKSPACE_ID,
} from '../../../design-document/workspaceRoots';

/** Reserved custom-store record; retain the two most recent original update logs. */
export const WORKSPACE_UPGRADE_BACKUPS_KEY =
  'crystal:workspace-upgrade-backups';
const BACKUP_RETENTION = 2;

type StoredUpdate = { key: IDBValidKey; bytes: Uint8Array };
interface UpgradeBackup {
  fromVersion: number;
  toVersion: number;
  appliedMigrationIds: readonly string[];
  sourceUpdates: readonly StoredUpdate[];
}

function openExistingDatabase(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let absent = false;
    let blocked = false;
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      // Opening a missing database must never create an empty replacement.
      absent = true;
      request.transaction!.abort();
    };
    request.onerror = () => {
      if (absent) resolve(null);
      else
        reject(request.error ?? new Error('Could not read workspace database'));
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Workspace database is blocked'));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

function updateBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new Error('Workspace contains an invalid stored Yjs update');
}

function readUpdates(db: IDBDatabase): Promise<StoredUpdate[]> {
  return new Promise((resolve, reject) => {
    const updates: StoredUpdate[] = [];
    const transaction = db.transaction('updates', 'readonly');
    const request = transaction.objectStore('updates').openCursor();
    let failure: unknown;
    request.onsuccess = () => {
      try {
        const cursor = request.result;
        if (!cursor) return;
        updates.push({ key: cursor.key, bytes: updateBytes(cursor.value) });
        cursor.continue();
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(updates);
    transaction.onabort = transaction.onerror = () =>
      reject(
        failure ??
          transaction.error ??
          new Error('Could not read workspace updates'),
      );
  });
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return (
    left.length === right.length &&
    left.every((byte, index) => byte === right[index])
  );
}

function publishUpgrade(
  db: IDBDatabase,
  expected: readonly StoredUpdate[],
  update: Uint8Array,
  backup: UpgradeBackup,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['updates', 'custom'], 'readwrite');
    const updates = transaction.objectStore('updates');
    const custom = transaction.objectStore('custom');
    const request = updates.openCursor();
    let index = 0;
    let failure: unknown;
    const abort = (error: unknown) => {
      failure = error;
      transaction.abort();
    };
    request.onsuccess = () => {
      try {
        const cursor = request.result;
        const previous = expected[index];
        if (cursor) {
          if (
            !previous ||
            indexedDB.cmp(cursor.key, previous.key) !== 0 ||
            !equalBytes(updateBytes(cursor.value), previous.bytes)
          ) {
            throw new Error(
              'Workspace changed while preparing its upgrade; reopen it to try again',
            );
          }
          index++;
          cursor.continue();
          return;
        }
        if (index !== expected.length)
          throw new Error(
            'Workspace changed while preparing its upgrade; reopen it to try again',
          );
        const backups = custom.get(WORKSPACE_UPGRADE_BACKUPS_KEY);
        backups.onsuccess = () => {
          try {
            const history: unknown = backups.result;
            if (history !== undefined && !Array.isArray(history))
              throw new Error(
                'Workspace upgrade recovery history is malformed',
              );
            const retained: readonly unknown[] = history ?? [];
            // Both the version/content delta and its original recovery data commit together.
            updates.add(update);
            custom.put(
              [...retained.slice(-(BACKUP_RETENTION - 1)), backup],
              WORKSPACE_UPGRADE_BACKUPS_KEY,
            );
          } catch (error) {
            abort(error);
          }
        };
      } catch (error) {
        abort(error);
      }
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () =>
      reject(
        failure ??
          transaction.error ??
          new Error('Workspace upgrade was not committed'),
      );
  });
}

/** Called only after a hydrated provider discovers an older workspace and releases ownership. */
export async function upgradeIndexeddbWorkspace(
  database: string,
  workspaceId: unknown,
): Promise<Uint8Array> {
  if (typeof navigator === 'undefined' || !navigator.locks)
    throw new Error(
      'Upgrading this workspace requires Web Locks; open it in a supported browser',
    );
  return withBrowserPersistenceMigration([database], async () => {
    const db = await openExistingDatabase(database);
    if (!db)
      throw new Error('Workspace database disappeared before its upgrade');
    const doc = new Y.Doc();
    try {
      const sourceUpdates = await readUpdates(db);
      for (const record of sourceUpdates) Y.applyUpdate(doc, record.bytes);
      if (doc.getMap(META).get(META_WORKSPACE_ID) !== workspaceId)
        throw new Error(
          'Workspace identity changed while preparing its upgrade',
        );
      const prepared = prepareYjsWorkspaceUpgrade(doc);
      // Another opener may have already won admission and published the upgrade.
      if (!prepared) return Y.encodeStateAsUpdate(doc);
      await publishUpgrade(db, sourceUpdates, prepared.update, {
        fromVersion: prepared.fromVersion,
        toVersion: prepared.toVersion,
        appliedMigrationIds: prepared.appliedMigrationIds,
        sourceUpdates,
      });
      return prepared.update;
    } finally {
      doc.destroy();
      db.close();
    }
  });
}
