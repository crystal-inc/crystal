import * as Y from 'yjs';
import type { LocalLibraryHandle } from '@/platform';
import {
  withBrowserPersistenceMigration,
  encodeKeyedValue,
  type WorkspaceReservation,
} from '@repo/workspace/persistence';
import {
  digestBytes,
  digestRecord,
  inspectLegacyLocalLibrary,
  readLegacyDocument,
  type LegacyLibraryManifest,
} from './migrationManifest';
export interface LegacyLibraryClaim {
  readonly sourceId: string;
  readonly sourceRevision: string;
  readonly accountId: string;
  readonly confirmed: true;
  readonly closedOtherInstances: true;
}
export interface MigrationReceipt {
  readonly version: 1;
  readonly sourceId: string;
  readonly revision: string;
  readonly libraryId: string;
  readonly documents: readonly {
    streamId: string;
    revision: string;
    sequence: string;
  }[];
}
export async function migrateLegacyLocalLibrary({
  manifest,
  target,
  claim,
  signal,
}: {
  manifest: LegacyLibraryManifest;
  target: LocalLibraryHandle;
  claim: LegacyLibraryClaim;
  signal: AbortSignal;
}): Promise<MigrationReceipt> {
  if (
    claim.confirmed !== true ||
    claim.closedOtherInstances !== true ||
    claim.accountId !== target.accountId ||
    claim.sourceId !== manifest.sourceId ||
    claim.sourceRevision !== manifest.revision
  )
    throw new Error(
      'An explicit claim for this account and source is required',
    );
  return withBrowserPersistenceMigration(
    manifest.documents.map((doc) => doc.database),
    async () => {
      const assertSource = async () => {
        signal.throwIfAborted();
        if ((await inspectLegacyLocalLibrary())?.revision !== manifest.revision)
          throw new Error(
            'Older local files changed. Inspect them again before importing.',
          );
      };
      await assertSource();
      const claimKey = `migration:${manifest.sourceId}:${manifest.revision}:claim`;
      const owned = await target.values.getOrCreate(claimKey, () => claim);
      if (JSON.stringify(owned) !== JSON.stringify(claim))
        throw new Error('This migration has another claim');
      const completed = await target.values.get<MigrationReceipt>(
        `migration:${manifest.sourceId}:complete`,
      );
      if (completed !== undefined) {
        if (
          completed.version !== 1 ||
          completed.sourceId !== manifest.sourceId ||
          completed.revision !== manifest.revision ||
          completed.libraryId !== target.libraryId ||
          !Array.isArray(completed.documents) ||
          completed.documents.length !== manifest.documents.length
        )
          throw new Error('Invalid completed import receipt');
        for (const [index, entry] of manifest.documents.entries()) {
          const saved = completed.documents[index];
          if (
            !saved ||
            saved.streamId !== entry.streamId ||
            saved.revision !== entry.revision
          )
            throw new Error('Invalid completed import receipt');
          const operationId = `migration-${await digestRecord([manifest.sourceId, entry.streamId, entry.revision])}`;
          const proof = await target.journal.resolveReceipt(operationId);
          if (
            !proof ||
            proof.libraryId !== target.libraryId ||
            proof.workspaceId !==
              (entry.streamId === 'catalog' ? null : entry.streamId) ||
            proof.sequence !== saved.sequence
          )
            throw new Error('Completed import has no matching native receipt');
        }
        signal.throwIfAborted();
        await target.completeMigration?.(manifest.sourceId, manifest.revision);
        return completed;
      }
      const documents: {
        streamId: string;
        revision: string;
        sequence: string;
      }[] = [];
      const reservations: WorkspaceReservation[] = [];
      for (const entry of manifest.documents) {
        signal.throwIfAborted();
        const source = await readLegacyDocument(entry.database);
        if (!source || source.revision !== entry.revision)
          throw new Error('Older local files changed during import');
        const operationId = `migration-${await digestRecord([manifest.sourceId, entry.streamId, entry.revision])}`;
        if (entry.streamId !== 'catalog')
          reservations.push(
            await target.storage.reserve(entry.streamId, operationId),
          );
        let receipt = await target.journal.resolveReceipt(operationId);
        if (!receipt)
          receipt = await target.journal.append({
            streamId: entry.streamId,
            operationId,
            update: source.bytes,
          });
        if (
          receipt.workspaceId !==
            (entry.streamId === 'catalog' ? null : entry.streamId) ||
          receipt.libraryId !== target.libraryId
        )
          throw new Error('Import receipt does not match this file');
        const stored = await target.journal.load(entry.streamId);
        const check = new Y.Doc();
        try {
          if (stored.checkpoint) Y.applyUpdate(check, stored.checkpoint);
          for (const update of stored.updates) Y.applyUpdate(check, update);
          if (
            (await digestBytes(Y.encodeStateAsUpdate(check))) !==
            (await digestBytes(source.bytes))
          )
            throw new Error('Imported file verification failed');
        } finally {
          check.destroy();
        }
        // Inspection proved a supported, self-contained Yjs document. Catalog
        // custom values include the exact bootstrap and preview bodies.
        for (const item of source.custom) {
          const targetKey =
            entry.streamId === 'catalog'
              ? item.key
              : `legacy-document:${entry.streamId}:${item.key}`;
          await target.values.put(targetKey, item.value);
          if (
            (await digestBytes(
              encodeKeyedValue(await target.values.get(targetKey)),
            )) !== (await digestBytes(encodeKeyedValue(item.value)))
          )
            throw new Error('Imported resource verification failed');
        }
        await assertSource();
        const proof = {
          streamId: entry.streamId,
          revision: entry.revision,
          sequence: receipt.sequence,
        };
        await target.values.put(
          `migration:${manifest.sourceId}:${entry.streamId}`,
          proof,
        );
        if (
          entry.streamId !== 'catalog' &&
          (await target.storage.inspect(
            reservations[reservations.length - 1]!,
          )) === 'reserved'
        )
          await target.storage.markPopulated(
            reservations[reservations.length - 1]!,
          );
        documents.push(proof);
      }
      await assertSource();
      for (const reservation of reservations)
        await target.storage.markPublished(reservation);
      const result: MigrationReceipt = {
        version: 1,
        sourceId: manifest.sourceId,
        revision: manifest.revision,
        libraryId: target.libraryId,
        documents,
      };
      await target.values.put(
        `migration:${manifest.sourceId}:complete`,
        result,
      );
      await target.journal.flush();
      await target.completeMigration?.(manifest.sourceId, manifest.revision);
      return result;
    },
  );
}
