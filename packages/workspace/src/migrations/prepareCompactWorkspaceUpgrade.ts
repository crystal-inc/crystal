import {
  CompactDocumentState,
  decodeSnapshot,
  encodeSnapshot,
  openSnapshot,
  type ClientBatch,
} from '@repo/document-ops';
import { CompactDocument } from '@repo/engine/compact';
import { canonicalJsonStringify, sha256 } from '@repo/shared';
import {
  decodeCompactWorkspaceCapture,
  encodeCompactWorkspaceCapture,
} from '../compact/compactWorkspaceSnapshot';
import { DocumentMigrationError } from './DocumentMigrationError';
import { WorkspaceSchemaVersionError } from '../design-document/workspaceSchema';
import { migrateDocument } from './migrateDocument';
import { planMigration } from './planMigration';
import { WORKSPACE_COMPACT_MIGRATIONS } from './registry';
import type { CompactStoredState } from '../persistence/CompactPersistence';
export interface CompactUpgradeSource {
  readonly snapshot: Uint8Array | null;
  readonly revision?: string | null;
  readonly log?: CompactStoredState['log'];
  readonly pending?: readonly ClientBatch[];
}
export interface PreparedCompactWorkspaceUpgrade {
  readonly snapshot: Uint8Array;
  readonly revision: string;
  readonly pending: readonly ClientBatch[];
  readonly sourceCapture: Uint8Array;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly appliedMigrationIds: readonly string[];
  readonly headSeq: number;
}
/** Prepare in isolation, before transport/runtime attachment or any durable write. */
export function prepareCompactWorkspaceUpgrade(
  source: CompactUpgradeSource,
  workspaceId: string,
  resources: () => Uint8Array,
  candidate?: CompactDocument,
): PreparedCompactWorkspaceUpgrade | null {
  const document =
    candidate ??
    (source.snapshot
      ? CompactDocument.fromSnapshot(source.snapshot, {
          revisionSeed: source.revision ?? undefined,
        })
      : new CompactDocument(new CompactDocumentState()));
  const invalid: (message: string) => never = (message) => {
    throw new DocumentMigrationError(
      'DOCUMENT_MIGRATION_FAILED',
      `workspace/compact: ${message}`,
    );
  };
  try {
    const log = source.log ?? [];
    const pending = source.pending ?? [];
    if (!candidate) document.replayCommitted(log);
    document.restorePending(pending);
    if (!document.exists('meta', 'meta')) return null;
    if (document.get('meta', 'meta', 'workspaceId') !== workspaceId)
      invalid('workspace identity does not match its source');
    const effectiveVersion = document.get('meta', 'meta', 'storeVersion');
    const committedVersion = document.committed.get(
      'meta',
      'meta',
      'storeVersion',
    );
    const version = committedVersion ?? effectiveVersion;
    if (
      typeof version !== 'number' ||
      version < WORKSPACE_COMPACT_MIGRATIONS.minimumVersion ||
      version > WORKSPACE_COMPACT_MIGRATIONS.currentVersion
    )
      throw new WorkspaceSchemaVersionError(version);
    const plan = planMigration(version, WORKSPACE_COMPACT_MIGRATIONS);
    if (effectiveVersion !== version)
      invalid('pending work changes the document schema version');
    if (plan.length === 0) return null;
    if (document.committed.get('meta', 'meta', 'workspaceId') !== workspaceId)
      invalid('committed workspace identity does not match its source');
    let contiguous = source.snapshot
      ? openSnapshot(source.snapshot).state.headSeq
      : 0;
    for (const entry of log) {
      if (entry.seq <= contiguous) continue;
      if (entry.seq !== contiguous + 1)
        invalid('committed log has a missing sequence');
      contiguous = entry.seq;
    }
    document.loadAllPages();
    const headSeq = document.committed.headSeq;
    const sourceResources = resources();
    const sourceCapture = encodeCompactWorkspaceCapture({
      committed: encodeSnapshot(document.committed),
      pending,
      resources: sourceResources,
    });
    const result = migrateDocument(
      sourceCapture,
      WORKSPACE_COMPACT_MIGRATIONS,
      {
        readVersion(bytes) {
          const capture = decodeCompactWorkspaceCapture(bytes);
          const version = decodeSnapshot(capture.committed).get(
            'meta',
            'meta',
            'storeVersion',
          );
          if (typeof version !== 'number')
            invalid('invalid migrated schema version');
          return version;
        },
      },
    );
    const upgraded = decodeCompactWorkspaceCapture(result.bytes);
    if (
      upgraded.resources.length !== sourceResources.length ||
      !upgraded.resources.every(
        (byte, index) => byte === sourceResources[index],
      )
    )
      invalid('resource changes require a migration across both databases');
    if (
      canonicalJsonStringify(upgraded.pending) !==
      canonicalJsonStringify(pending)
    )
      invalid('pending operation identities and semantics must be preserved');
    const upgradedDocument = CompactDocument.fromSnapshot(upgraded.committed);
    try {
      if (upgradedDocument.committed.headSeq !== headSeq)
        invalid('migration changed the source sequence');
      if (upgradedDocument.get('meta', 'meta', 'workspaceId') !== workspaceId)
        invalid('migration changed workspace identity');
      upgradedDocument.restorePending(upgraded.pending);
      if (
        upgradedDocument.get('meta', 'meta', 'storeVersion') !==
          WORKSPACE_COMPACT_MIGRATIONS.currentVersion ||
        upgradedDocument.get('meta', 'meta', 'workspaceId') !== workspaceId
      )
        invalid('pending work changes migrated schema or identity');
    } finally {
      upgradedDocument.destroy();
    }
    return {
      snapshot: upgraded.committed.slice(),
      revision: sha256(
        `${document.committedRevision}\u0000${result.appliedMigrationIds.join('\u0000')}`,
      ),
      pending: upgraded.pending,
      sourceCapture,
      fromVersion: result.fromVersion,
      toVersion: result.toVersion,
      appliedMigrationIds: result.appliedMigrationIds,
      headSeq,
    };
  } finally {
    if (!candidate) document.destroy();
  }
}
