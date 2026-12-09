import * as Y from 'yjs';
import {
  WorkspaceDoc,
  getLocalWorkspaceCatalogBinding,
  type WorkspaceCatalog,
  type WorkspaceId,
  type WorkspaceRef,
} from '@repo/workspace';
import { createImportedWorkspace } from '@repo/workspace/operations';
import { digestBytes } from '@/features/local-library-migration/migrationManifest';
import type { LocalLibraryHandle } from '@/platform';
import { decodeLocalDocumentRecovery } from './localDocumentRecovery';
import { acquireLocalImportedDocument } from './openLocalWorkspaceDocument';
import {
  decodePendingLocalRecovery,
  type PendingRecoveryPart,
} from './pendingLocalRecovery';

function assignRecoveryClientId(doc: Y.Doc, digest: string) {
  let clientId = Number.parseInt(digest.slice(0, 8), 16);
  while (doc.store.clients.has(clientId)) clientId = (clientId + 1) >>> 0;
  doc.clientID = clientId;
}

/** Explicit recovery import. Complete files become separate copies; pending library
 * archives can only be reapplied to their exact original native account/library. */
export async function importLocalRecovery({
  bytes,
  target,
  catalog,
}: {
  bytes: Uint8Array;
  target: LocalLibraryHandle;
  catalog: WorkspaceCatalog;
}): Promise<readonly WorkspaceRef[]> {
  const input = await inspectLocalRecovery({ bytes, target, catalog });
  if (input.kind === 'pending') {
    const parts = input.parts;
    const binding = getLocalWorkspaceCatalogBinding(catalog)!;
    for (const part of parts) {
      if (part.kind === 'catalog')
        await binding.restoreRecovery(part.update, part.bootstrap);
      else
        await target.journal.append({
          streamId: part.workspaceId!,
          operationId: `recovery-${await digestBytes(part.update)}`,
          update: part.update,
        });
    }
    await target.journal.flush();
    return parts
      .filter((part) => part.kind === 'document')
      .map((part) => ({
        workspaceId: part.workspaceId!,
        origin: {
          kind: 'local',
          accountId: target.accountId,
          libraryId: target.libraryId,
        },
      }));
  }
  const source = input.source;
  const digest = await digestBytes(bytes),
    attemptId = `recovery-${digest}`;
  const workspaceId = await target.values.getOrCreate<string>(
    `recovery-file:${digest}`,
    () => crypto.randomUUID(),
  );
  const reservation = await target.storage.reserve(workspaceId, attemptId);
  if ((await target.storage.inspect(reservation)) === 'reserved') {
    const copy = new Y.Doc();
    let update: Uint8Array;
    try {
      Y.applyUpdate(copy, source.update);
      assignRecoveryClientId(copy, digest);
      copy.getMap('meta').set('workspaceId', workspaceId);
      update = Y.encodeStateAsUpdate(copy);
    } finally {
      copy.destroy();
    }
    await target.journal.append({
      streamId: workspaceId,
      operationId: attemptId,
      update,
    });
    await target.storage.markPopulated(reservation);
  }
  const team = await catalog.getCurrentTeam();
  if (!team) throw Error('No local team');
  const project = (await catalog.listProjects(team.id))[0];
  if (!project) throw Error('No local project');
  const identity = await catalog.getLocalIdentity();
  const imported = await createImportedWorkspace(
    {
      workspaceId,
      namespace: target.storage,
      acquireDocument: (document) =>
        acquireLocalImportedDocument(
          getLocalWorkspaceCatalogBinding(catalog)!,
          document,
        ),
      attemptId,
      workspaceName: 'Recovered file',
      isRegistered: async () =>
        !!(await catalog.getWorkspace(workspaceId as WorkspaceId)),
      register: () =>
        catalog
          .createWorkspace({
            id: workspaceId as WorkspaceId,
            name: 'Recovered file',
            location: {
              kind: 'project',
              teamId: team.id,
              projectId: project.id,
            },
            actorId: identity.userId,
            at: Date.now(),
          })
          .then(() => {}),
    },
    async () => {
      throw Error('Recovery state must be staged before opening');
    },
  );
  await imported.dispose();
  return [
    {
      workspaceId,
      origin: {
        kind: 'local',
        accountId: target.accountId,
        libraryId: target.libraryId,
      },
    },
  ];
}
export async function inspectLocalRecovery({
  bytes,
  target,
  catalog,
}: {
  bytes: Uint8Array;
  target: LocalLibraryHandle;
  catalog: WorkspaceCatalog;
}) {
  const nativeCatalog = getLocalWorkspaceCatalogBinding(catalog);
  if (
    !nativeCatalog ||
    nativeCatalog.storage.libraryId !== target.libraryId ||
    (nativeCatalog.origin &&
      nativeCatalog.origin.accountId !== target.accountId)
  )
    throw Error(
      'Recovery catalog must belong to the target native account and library',
    );
  if (new TextDecoder().decode(bytes.subarray(0, 5)) === 'CLRP1') {
    const parts = await decodePendingLocalRecovery(bytes);
    if (
      parts.some(
        (part) =>
          part.accountId !== target.accountId ||
          part.libraryId !== target.libraryId,
      )
    )
      throw Error('Pending recovery requires the same account and library');
    const binding = getLocalWorkspaceCatalogBinding(catalog);
    if (!binding) throw Error('Native catalog is required');
    const current = await binding.captureRecovery();
    const missing = new Set<string>();
    const validated: PendingRecoveryPart[] = [];
    for (const part of parts) {
      if (part.kind === 'catalog') {
        for (const id of await binding.validateRecovery(
          part.update,
          part.bootstrap,
        ))
          await target.assertCanOpenDocument(id);
        if (
          JSON.stringify(part.bootstrap) !== JSON.stringify(current.bootstrap)
        )
          throw Error('Recovery belongs to a different library bootstrap');
        validated.push(part);
      } else {
        await target.assertCanOpenDocument(part.workspaceId!);
        const document = await validate(part.workspaceId!, part.update);
        for (const key of document.missingOverrideImages) missing.add(key);
        validated.push({ ...part, update: document.update });
      }
    }
    return {
      kind: 'pending' as const,
      parts: validated,
      missingOverrideImages: [...missing],
    };
  }
  const source = await decodeLocalDocumentRecovery(bytes);
  if (source.reference.origin.accountId !== target.accountId)
    throw Error('Recovery requires the same account');
  const { update, missingOverrideImages } = await validate(
    source.reference.workspaceId,
    source.update,
  );
  return {
    kind: 'document' as const,
    source: { ...source, update },
    missingOverrideImages,
  };
}

async function validate(workspaceId: string, update: Uint8Array) {
  const check = new Y.Doc();
  try {
    Y.applyUpdate(check, update);
    if (
      check.store.pendingStructs ||
      check.store.pendingDs ||
      check.getMap('pages').size === 0
    )
      throw Error('Recovery contains no complete document');
  } finally {
    check.destroy();
  }
  const revision = await digestBytes(update);
  const doc = await WorkspaceDoc.createEphemeralFromSnapshot(
    {
      workspaceId,
      update,
      revision,
    },
    { imageStore: null },
  );
  try {
    if (!doc.getPages().length) throw Error('Recovery contains no pages');
    for (const font of doc.getFontMetadata())
      if (!doc.getFont(font.id))
        throw Error('Recovery contains an unavailable font body');
    const missingLinks: string[] = [];
    const { missingOverrideImages } = await doc.captureRecoverySnapshot((key) =>
      missingLinks.push(key),
    );
    if (missingLinks.length) {
      // Earlier recovery writers omitted external links. A retry must publish the same update.
      assignRecoveryClientId(doc.ydoc, revision);
      doc.recordImportedImagePlaceholders(missingLinks, 'linked');
      update = doc.captureSnapshot().update;
    }
    return { missingOverrideImages, update };
  } finally {
    await doc.destroy();
  }
}
