import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { assertWorkspaceCanEdit } from '@/features/editor/core/workspace/workspaceEditAuthority';
import type {
  AgentEditorContext,
  AgentSessionModelOption,
} from '@repo/api-contracts';
import type { AgentSessionService } from './agentSessionService';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

/** A new chat: its session pinned to `model`, then its first message — what "New task" + Send means. */
export async function startAgentChat(
  service: AgentSessionService,
  input: Readonly<{
    documentId: string;
    model: AgentSessionModelOption;
    text: string;
    editorContext: AgentEditorContext;
    attachments?: readonly AiAttachmentRef[];
  }>,
): Promise<Readonly<{ sessionId: string; turnId: string }>> {
  const doc = getCurrentDoc();
  if (doc?.id === input.documentId) assertWorkspaceCanEdit(doc);
  const session = await service.createSession({
    documentId: input.documentId,
    model: input.model,
  });
  const { turnId } = await service.sendMessage({
    documentId: input.documentId,
    sessionId: session.sessionId,
    text: input.text,
    editorContext: input.editorContext,
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
  });
  return { sessionId: session.sessionId, turnId };
}
