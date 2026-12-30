import type { WorkspaceRef } from '@repo/workspace';
import type {
  OpenedWorkspace,
  WorkspaceDocumentService,
} from '@/features/workspace-runtime/types';
import type { LocalAgentDocuments } from './localAgentDocuments';

/**
 * Borrow a file for an agent without showing it: the same pooled document an editor of it
 * holds (so a file the user has open shows the agent's edits live), kept in the on-device
 * helper and answering the agent's looks until `signal` aborts. The caller gives the
 * document back with `close`.
 */
export async function borrowUnseenDocument(input: {
  readonly documents: Pick<WorkspaceDocumentService, 'open'>;
  readonly agentDocuments: Pick<LocalAgentDocuments, 'retainEditor'>;
  readonly ref: WorkspaceRef;
  readonly signal: AbortSignal;
}): Promise<OpenedWorkspace> {
  const opened = await input.documents.open(input.ref, input.signal);
  input.agentDocuments.retainEditor(opened.doc, input.signal, { unseen: true });
  return opened;
}
