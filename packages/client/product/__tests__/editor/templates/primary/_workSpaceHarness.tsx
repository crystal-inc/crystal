import { useState, type ReactNode } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  WorkSpaceContext,
  useWorkSpace,
  useWorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';

/** The real work-space value over the open test document, as the Layout builds it. */
export function WorkSpaceHarness({
  children,
  initialSessionId,
}: {
  children: ReactNode;
  initialSessionId?: string;
}) {
  const doc = useWorkspaceDoc();
  const [tokensOpen, setTokensOpen] = useState(false);
  const value = useWorkSpaceValue({
    open: tokensOpen,
    toggle: () => setTokensOpen((current) => !current),
    documentId: doc.id,
    ...(initialSessionId ? { initialSessionId } : {}),
  });
  return (
    <WorkSpaceContext value={value}>
      <button type='button' onClick={value.toggleChat}>
        Probe toggle panel
      </button>
      {children}
    </WorkSpaceContext>
  );
}

/** What a test reads and drives of the work space without the Layout. */
export function WorkSpaceProbe() {
  const workSpace = useWorkSpace();
  const view = workSpace.view;
  return (
    <>
      <output aria-label='Panel open'>{String(workSpace.chatOpen)}</output>
      <output aria-label='Tokens open'>{String(workSpace.tokensOpen)}</output>
      <output aria-label='Components open'>
        {String(workSpace.componentsOpen)}
      </output>
      <output aria-label='Can create chat'>
        {String(workSpace.canCreateChat)}
      </output>
      <output aria-label='Workspace view'>
        {view.kind === 'chat' ? `chat:${view.sessionId}` : view.kind}
      </output>
      <output aria-label='Draft error'>
        {view.kind === 'new-chat' ? (view.error ?? '') : ''}
      </output>
      <output aria-label='Draft text'>
        {view.kind === 'new-chat' ? (view.draft ?? '') : ''}
      </output>
      <button type='button' onClick={() => workSpace.newChat()}>
        Probe new chat
      </button>
      <button
        type='button'
        onClick={() => workSpace.startChat('Build a pricing page')}
      >
        Probe start chat
      </button>
      <button type='button' onClick={workSpace.showTokens}>
        Probe tokens
      </button>
      <button type='button' onClick={workSpace.showComponents}>
        Probe components
      </button>
      <button type='button' onClick={workSpace.reset}>
        Probe reset
      </button>
    </>
  );
}
