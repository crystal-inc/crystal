import type {
  LocalAgentEditorRequest,
  LocalAgentEditorResult,
} from '@repo/api-contracts/local-ai/helper';
import { LocalMutationDeniedError } from '@repo/engine/scene';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import {
  ReadyForDevTargetError,
  setReadyForDev,
} from '@/features/editor/core/code-mode/readyForDev';
import { LocalAgentEditorRequestError } from '@/platform/localAgentEditorRequestError';

export async function setLocalReadyForDev(
  document: WorkspaceDoc,
  request: Extract<LocalAgentEditorRequest, { op: 'ready-for-dev' }>,
  signal: AbortSignal,
): Promise<Extract<LocalAgentEditorResult, { op: 'ready-for-dev' }>> {
  try {
    const { pageId, frames } = await setReadyForDev(
      document,
      request.input,
      signal,
    );
    return {
      op: request.op,
      pageId,
      frames: frames.map((frame) => ({
        ...frame,
        // Unicode matching leaves valid pairs intact and drops a surrogate cut by the wire limit.
        name: frame.name.slice(0, 200).replace(/[\uD800-\uDFFF]/gu, ''),
      })),
    };
  } catch (error) {
    signal.throwIfAborted();
    const cause = error instanceof AtomicError ? error.cause : error;
    if (cause instanceof LocalMutationDeniedError)
      throw new LocalAgentEditorRequestError(
        'document-access-denied',
        cause.message,
      );
    if (cause instanceof ReadyForDevTargetError)
      throw new LocalAgentEditorRequestError(
        'document-write-rejected',
        cause.message,
      );
    throw error;
  }
}
