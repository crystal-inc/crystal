import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  assertWorkspaceCanEdit,
  WorkspaceEditDeniedError,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import type {
  AgentEditorContext,
  AgentSessionModelOption,
  AgentSessionPurpose,
  AgentMessagePresentation,
} from '@repo/api-contracts';
import type {
  AgentSessionService,
  AgentChatLaunch,
} from './agentSessionService';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

/** Capture before readiness or any other await; a queued launch cannot adopt the next editor. */
export function captureAgentChatLaunch(
  service: AgentSessionService,
  documentId: string,
): AgentChatLaunch {
  const doc = getCurrentDoc();
  if (!doc || doc.id !== documentId) throw new WorkspaceEditDeniedError();
  assertWorkspaceCanEdit(doc);
  const launch = service.captureLaunch(documentId);
  return {
    createSession(input) {
      assertWorkspaceCanEdit(doc);
      return launch.createSession(input);
    },
    sendMessage(input) {
      assertWorkspaceCanEdit(doc);
      return launch.sendMessage(input);
    },
  };
}

/** A new chat: its session pinned to `model`, then its first message — what "New chat" + Send means. */
export async function startAgentChat(
  service: AgentSessionService,
  input: Readonly<{
    documentId: string;
    model: AgentSessionModelOption;
    text: string;
    presentation?: AgentMessagePresentation;
    editorContext: AgentEditorContext;
    attachments?: readonly AiAttachmentRef[];
    purpose?: AgentSessionPurpose;
    signal?: AbortSignal;
  }>,
  launch = captureAgentChatLaunch(service, input.documentId),
): Promise<Readonly<{ sessionId: string; turnId: string }>> {
  input.signal?.throwIfAborted();
  const session = await launch.createSession({
    documentId: input.documentId,
    model: input.model,
    ...(input.purpose ? { purpose: input.purpose } : {}),
  });
  input.signal?.throwIfAborted();
  const { turnId } = await launch.sendMessage({
    documentId: input.documentId,
    sessionId: session.sessionId,
    text: input.text,
    ...(input.presentation ? { presentation: input.presentation } : {}),
    editorContext: input.editorContext,
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
  });
  return { sessionId: session.sessionId, turnId };
}
