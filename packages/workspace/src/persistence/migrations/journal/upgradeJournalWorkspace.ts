import * as Y from 'yjs';
import { sha256 } from '@repo/shared';
import { prepareYjsWorkspaceUpgrade } from '../../../migrations/prepareYjsWorkspaceUpgrade';
import {
  WorkspaceWriteError,
  type WorkspaceJournal,
  type WorkspaceWriteReceipt,
} from '../../types';

/** Run before collectors/runtime attach: a prepared delta is visible only after durable publication. */
export async function upgradeJournalWorkspace(
  journal: WorkspaceJournal,
  streamId: string,
  sequence: string,
  doc: Y.Doc,
): Promise<void> {
  const upgrade = prepareYjsWorkspaceUpgrade(doc);
  if (!upgrade) return;
  if (doc.getMap('meta').get('workspaceId') !== streamId)
    throw new WorkspaceWriteError(
      'not-committed',
      'Migration source identity does not match its stream',
    );
  const operationId = `migration:${sha256(JSON.stringify([streamId, sequence, sha256(upgrade.update)]))}`;
  let receipt: WorkspaceWriteReceipt;
  try {
    receipt = await journal.publishMigration({
      streamId,
      operationId,
      expectedSequence: sequence,
      update: upgrade.update,
    });
  } catch (error) {
    if (
      error instanceof WorkspaceWriteError &&
      error.outcome === 'not-committed'
    )
      throw error;
    // Do not regenerate/retry a payload with fresh Yjs clocks after an uncertain commit.
    const resolved = await journal.resolveReceipt(operationId);
    if (!resolved) throw error;
    receipt = resolved;
  }
  if (
    receipt.operationId !== operationId ||
    receipt.workspaceId !== streamId ||
    !receipt.libraryId ||
    !/^(0|[1-9][0-9]*)$/.test(sequence) ||
    !/^[1-9][0-9]*$/.test(receipt.sequence) ||
    BigInt(receipt.sequence) <= BigInt(sequence)
  )
    throw new WorkspaceWriteError('unknown', 'Invalid migration receipt');
  Y.applyUpdate(doc, upgrade.update, 'workspace-schema-upgrade');
}
