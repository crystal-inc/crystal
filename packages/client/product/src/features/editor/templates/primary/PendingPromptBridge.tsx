import { use, useEffect } from 'react';
import {
  hasPendingEditorPrompt,
  takePendingEditorPrompt,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import { WorkSpaceContext } from './WorkSpaceContext';

/**
 * Starts the chat a prompt written before this file existed asked for — the dashboard's
 * "what do you want to do?" — once the work space can start one. The prompt is taken only when
 * it is sent, so a file whose model catalog is still loading keeps it until it can. Its files go
 * with it; whether this file's agent takes them is the work space's decision.
 */
export function PendingPromptBridge() {
  const workSpace = use(WorkSpaceContext);
  const documentId = workSpace?.documentId;
  const ready = workSpace?.canCreateChat ?? false;
  const startChat = workSpace?.startChat;
  useEffect(() => {
    if (!documentId || !ready || !startChat) return;
    if (!hasPendingEditorPrompt(documentId)) return;
    const prompt = takePendingEditorPrompt(documentId);
    if (!prompt) return;
    startChat(
      prompt.text,
      prompt.modelId,
      undefined,
      prompt.attachments ? { attachments: prompt.attachments } : undefined,
    );
  }, [documentId, ready, startChat]);
  return null;
}
