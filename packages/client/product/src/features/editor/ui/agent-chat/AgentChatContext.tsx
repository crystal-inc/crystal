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
  AgentChatMeta,
  AgentChatValue,
} from '@/features/agent/domain/agentChatView';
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
  readonly resolveArtifact: AgentArtifactResolver;
  readonly composerRef: RefObject<AiPromptEditorHandle | null>;
}

const AgentChatContext = createContext<AgentChatPresentation | null>(null);

export function useAgentChatContext(): AgentChatPresentation {
  const value = use(AgentChatContext);
  if (!value)
    throw new Error('AgentChat parts must be used within <AgentChat.Provider>');
  return value;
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
  return (
    <AgentChatContext value={{ ...value, composerRef, resolveArtifact }}>
      {children}
    </AgentChatContext>
  );
}
