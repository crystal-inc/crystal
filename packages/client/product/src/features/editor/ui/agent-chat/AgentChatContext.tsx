import {
  createContext,
  use,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import type { AgentFileMention, AgentLocalFile } from '@repo/api-contracts';
import {
  createAgentArtifactResolver,
  type AgentArtifactResolver,
  type AgentInspectionImage,
} from '@/features/agent/domain/agentArtifacts';
import type {
  AgentChatActions,
  AgentChatMeta,
  AgentChatState,
  AgentChatValue,
} from '@/features/agent/domain/agentChatView';
import { useStableActions } from '@/shared/hooks/useStableActions';
import type { useWorkspaceProjects } from '@/features/editor/core/code-projects/mutations/useWorkspaceProjects';
import type { ResolveAttachmentPreview } from '../ai/AiAttachmentTrigger';
import type { AiPromptEditorHandle } from '../ai/composer/AiPromptEditor';
import type { ChatComponentArtifact } from './AgentChatComponent';

/** Layout for an agent session; data and behavior come through the provider. */
export interface AgentChatContextValue extends Omit<AgentChatValue, 'meta'> {
  readonly meta: AgentChatMeta & {
    resolveAttachmentPreview?: ResolveAttachmentPreview;
    requestComposer?: Readonly<{
      register(id: string, editor: AiPromptEditorHandle): () => void;
      activate(id: string): void;
    }>;
    renderFileMention?(
      mention: AgentFileMention,
      localFiles: readonly AgentLocalFile[],
    ): ReactNode;
    renderFile?(
      reference: Readonly<{ path: string; deviceId?: string }>,
      alt?: string,
    ): ReactNode;
    renderLookImage(assetRef: string, alt?: string): ReactNode;
    renderComponent?(artifact: ChatComponentArtifact): ReactNode;
    projects?: ReturnType<typeof useWorkspaceProjects>;
    renderImageInspection?(
      sources: readonly AgentInspectionImage[],
      render: (preview: ReactNode, loading?: boolean) => ReactNode,
    ): ReactNode;
  };
}

interface AgentChatPresentation extends AgentChatContextValue {
  readonly composerRef: RefObject<AiPromptEditorHandle | null>;
}

/**
 * What the messages of a conversation read. It stays the same value while a
 * request is typed and while another message streams in, so a long
 * conversation is drawn again only where it changed. A renderer whose answer
 * changes is therefore a new function, or draws a component that owns its data.
 */
interface AgentChatMessagesValue {
  readonly state: Pick<AgentChatState, 'canSendNow' | 'connectionLost'>;
  readonly actions: Pick<
    AgentChatActions,
    'answerRequest' | 'retryTurn' | 'selectLayers' | 'sendNow' | 'zoomToFrame'
  >;
  readonly meta: Pick<
    AgentChatContextValue['meta'],
    | 'renderComponent'
    | 'renderFile'
    | 'renderFileMention'
    | 'renderImageInspection'
    | 'renderLookImage'
    | 'requestComposer'
    | 'resolveAttachmentPreview'
    | 'retryableTurnId'
  >;
  readonly resolveArtifact: AgentArtifactResolver;
}

const AgentChatContext = createContext<AgentChatPresentation | null>(null);
const AgentChatMessagesContext = createContext<AgentChatMessagesValue | null>(
  null,
);

export function useAgentChatContext(): AgentChatPresentation {
  const value = use(AgentChatContext);
  if (!value)
    throw new Error('AgentChat parts must be used within <AgentChat.Provider>');
  return value;
}

/** For the parts of a message; the composer and the list read `useAgentChatContext`. */
export function useAgentChatMessages(): AgentChatMessagesValue {
  const value = use(AgentChatMessagesContext);
  if (!value)
    throw new Error('AgentChat parts must be used within <AgentChat.Provider>');
  return value;
}

function useMessagesValue(
  { state, actions, meta }: AgentChatContextValue,
  resolveArtifact: AgentArtifactResolver,
): AgentChatMessagesValue {
  // The session's actions close over the draft and the live turn; a message only calls them.
  const messageActions = useStableActions({
    answerRequest: actions.answerRequest,
    retryTurn: actions.retryTurn,
    selectLayers: actions.selectLayers,
    sendNow: actions.sendNow,
    zoomToFrame: actions.zoomToFrame,
  });
  const { canSendNow, connectionLost } = state;
  const {
    renderComponent,
    renderFile,
    renderFileMention,
    renderImageInspection,
    renderLookImage,
    requestComposer,
    resolveAttachmentPreview,
    retryableTurnId,
  } = meta;
  return useMemo(
    () => ({
      state: { canSendNow, connectionLost },
      actions: messageActions,
      meta: {
        renderComponent,
        renderFile,
        renderFileMention,
        renderImageInspection,
        renderLookImage,
        requestComposer,
        resolveAttachmentPreview,
        retryableTurnId,
      },
      resolveArtifact,
    }),
    [
      canSendNow,
      connectionLost,
      messageActions,
      renderComponent,
      renderFile,
      renderFileMention,
      renderImageInspection,
      renderLookImage,
      requestComposer,
      resolveAttachmentPreview,
      retryableTurnId,
      resolveArtifact,
    ],
  );
}

export function AgentChatProvider({
  value,
  children,
  composerRef: externalComposerRef,
}: {
  value: AgentChatContextValue;
  children: ReactNode;
  composerRef?: RefObject<AiPromptEditorHandle | null>;
}) {
  const localComposerRef = useRef<AiPromptEditorHandle>(null);
  const composerRef = externalComposerRef ?? localComposerRef;
  const resolveArtifact = useMemo(
    () => createAgentArtifactResolver(value.state.artifacts ?? []),
    [value.state.artifacts],
  );
  const messages = useMessagesValue(value, resolveArtifact);
  return (
    <AgentChatContext value={{ ...value, composerRef }}>
      <AgentChatMessagesContext value={messages}>
        {children}
      </AgentChatMessagesContext>
    </AgentChatContext>
  );
}
