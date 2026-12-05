import { use } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  peekPendingEditorPrompt,
  takePendingEditorPrompt,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import { WorkSpaceContext, type WorkSpaceValue } from './WorkSpaceContext';

/**
 * Starts the chat a prompt written before this file existed asked for — the dashboard's
 * "what do you want to do?" — once the work space can start one. The prompt is taken only when
 * it is sent, so a file whose model catalog is still loading keeps it until it can. Its files go
 * with it; whether this file's agent takes them is the work space's decision.
 */
export function PendingPromptBridge() {
  const workSpace = use(WorkSpaceContext);
  const prompt = workSpace && peekPendingEditorPrompt(workSpace.documentId);
  if (!workSpace || !prompt) return null;
  const ready = prompt.requiresLocalFolder
    ? workSpace.canCreateDeviceChat
    : workSpace.canCreateChat;
  return (
    <>
      {prompt.requiresLocalFolder ? (
        <OpenPendingChat
          key={`open:${workSpace.documentId}`}
          workSpace={workSpace}
        />
      ) : null}
      {ready ? (
        <StartPendingChat
          key={`start:${workSpace.documentId}`}
          workSpace={workSpace}
        />
      ) : null}
    </>
  );
}

function OpenPendingChat({ workSpace }: { workSpace: WorkSpaceValue }) {
  useMountEffect(() => workSpace.openChat());
  return null;
}

function StartPendingChat({ workSpace }: { workSpace: WorkSpaceValue }) {
  useMountEffect(() => {
    const { documentId, startChat } = workSpace;
    const prompt = peekPendingEditorPrompt(documentId);
    if (!prompt) return;
    const admitted = startChat(
      prompt.text,
      prompt.modelId,
      undefined,
      prompt.attachments || prompt.requiresLocalFolder
        ? {
            ...(prompt.attachments ? { attachments: prompt.attachments } : {}),
            ...(prompt.requiresLocalFolder && { requiresLocalFolder: true }),
          }
        : undefined,
    );
    if (admitted || !prompt.requiresLocalFolder)
      takePendingEditorPrompt(documentId);
  });
  return null;
}
