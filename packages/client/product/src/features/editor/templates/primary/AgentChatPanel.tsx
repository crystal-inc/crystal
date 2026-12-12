import type { CSSProperties, ReactNode, RefObject } from 'react';
import type { AgentFileMention } from '@repo/api-contracts';
import { AiInlineAttachment } from '@/features/editor/ui/ai/AiInlineAttachment';
import { resolveAgentAttachmentPreview } from '@/features/agent/application/resolveAgentAttachmentPreview';
import { agentRequestImageAttachments } from '@/features/agent/domain/agentAttachments';
import type { ResolveAttachmentPreview } from '@/features/editor/ui/ai/AiAttachmentTrigger';
import { useCanvasChatReferences } from '@/features/editor/ui/ai/composer/useCanvasChatReferences';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { useCallback, useMemo, useRef, useState } from 'react';
import { AGENT_LOOK_IMAGE_ALT } from '@/features/ai-agent/domain/aiNotices';
import { useAgentChat } from '@/features/agent/hooks/useAgentChat';
import type { UseAgentChatInput } from '@/features/agent/hooks/useAgentChatCore';
import { useAgentLookImage } from '@/features/agent/queries/useAgentLookImage';
import { AgentChat } from '@/features/editor/ui/agent-chat/AgentChat';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { useChatFileDrop } from '@/features/editor/ui/agent-chat/useChatFileDrop';
import { useAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { AgentChatImageInspection } from '@/features/editor/ui/agent-chat/AgentChatImageInspection';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/mutations/useWorkspaceProjects';
import { AgentChatProjectEvents } from '@/features/editor/core/code-projects/AgentChatProjectEvents';
import { AgentChatWorkspaceComponent } from '@/features/editor/ui/agent-chat/cards/AgentChatWorkspaceComponent';
import { AgentChatFile } from '@/features/editor/ui/agent-chat/AgentChatFile';
import {
  useAgentLocalFile,
  type AgentFileReference,
} from '@/features/agent/queries/useAgentLocalFile';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import {
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell/metrics';
import { AGENTS_CHAT_ATTRIBUTE } from './useChatComposerShortcut';

const CHAT_COLUMN_STYLE = {
  background: PANE_TRAY_FILL,
  '--chat-drop-radius': `${WORK_SURFACE_CORNER_RADIUS}px`,
  '--chat-drop-inset': `${WORK_SURFACE_PANE_INSET}px`,
  '--app-prompt-tray-bg': 'var(--app-shell-bg)',
  '--app-prompt-card-shadow': 'var(--app-raised-shadow)',
} as CSSProperties;

function LookImage({
  sessionId,
  assetRef,
  alt,
}: {
  sessionId: string | null;
  assetRef: string;
  alt?: string;
}) {
  const image = useAgentLookImage(sessionId, assetRef);
  if (image.isError) return <span>{alt ?? AGENT_LOOK_IMAGE_ALT}</span>;
  return <AgentChat.LookThumbnail src={image.data ?? null} alt={alt} />;
}

function LocalFile({
  workspaceId,
  reference,
  alt,
  render,
}: {
  workspaceId: string;
  reference: AgentFileReference;
  alt?: string;
  render?(
    file: import('@/features/editor/ui/agent-chat/AgentChatFile').AgentPreviewFile,
  ): ReactNode;
}) {
  const service = useAgentSessionService();
  const query = useAgentLocalFile(workspaceId, reference);
  const file = query.data;
  if (!file?.previewUrl) return null;
  const previewFile = { ...file, previewUrl: file.previewUrl };
  if (render) return render(previewFile);
  return (
    <AgentChatFile
      key={previewFile.previewUrl}
      file={previewFile}
      alt={alt}
      refresh={async () => {
        const next = (await query.refetch()).data;
        return next?.previewUrl
          ? { ...next, previewUrl: next.previewUrl }
          : null;
      }}
      open={async () => {
        const file = await query.refetch();
        if (file.data)
          await service.openLocalFile({
            documentId: workspaceId,
            reference: file.data,
          });
      }}
    />
  );
}

/** The editor panel owns the presentation; the session hook owns its server state. */
export function AgentChatPanel({
  editorRef,
  header,
  ...input
}: UseAgentChatInput & {
  editorRef?: RefObject<AiPromptEditorHandle | null>;
  header?: ReactNode;
}) {
  const chat = useAgentChat(input);
  const projects = useWorkspaceProjects(input.documentId);
  const service = useAgentSessionService();
  const localComposerRef = useRef<AiPromptEditorHandle>(null);
  const composerRef = editorRef ?? localComposerRef;
  const requestEditors = useRef(new Map<string, AiPromptEditorHandle>());
  const [activeRequestEditor, setActiveRequestEditor] =
    useState<AiPromptEditorHandle | null>(null);
  const requestComposer = useMemo(
    () => ({
      register(id: string, editor: AiPromptEditorHandle) {
        requestEditors.current.set(id, editor);
        setActiveRequestEditor(editor);
        return () => {
          if (requestEditors.current.get(id) !== editor) return;
          requestEditors.current.delete(id);
          const next = [...requestEditors.current.values()].at(-1) ?? null;
          setActiveRequestEditor((current) =>
            current === editor ? next : current,
          );
        };
      },
      activate(id: string) {
        const editor = requestEditors.current.get(id);
        if (editor) setActiveRequestEditor(editor);
      },
    }),
    [],
  );
  const canvasComposer = useMemo(
    () => ({
      get current() {
        return activeRequestEditor ?? composerRef.current;
      },
    }),
    [composerRef, activeRequestEditor],
  );
  useCanvasChatReferences(canvasComposer);
  const panelRef = useRef<HTMLElement>(null);
  const drop = useChatFileDrop(
    panelRef,
    chat.state.attachmentsAvailable !== false,
    (files, target) => {
      const answerInput =
        target instanceof Element
          ? target.closest('[data-agent-request-composer]')
          : null;
      if (answerInput) {
        requestEditors.current
          .get(answerInput.id)
          ?.insertAttachments(agentRequestImageAttachments(files));
        return;
      }
      const attached = chat.actions.addPickedFiles(files);
      composerRef.current?.insertAttachments(attached);
    },
  );

  const resolveAttachmentPreview = useCallback<ResolveAttachmentPreview>(
    async (attachment) => {
      return resolveAgentAttachmentPreview(
        service,
        {
          documentId: input.documentId,
          sessionId: input.sessionId,
        },
        attachment,
      );
    },
    [service, input.documentId, input.sessionId],
  );

  return (
    <section
      ref={panelRef}
      aria-label='AI conversation'
      {...{ [AGENTS_CHAT_ATTRIBUTE]: '' }}
      data-chat-file-drop-active={drop.active ? '' : undefined}
      className='relative flex min-h-0 min-w-0 flex-1 flex-col'
      style={CHAT_COLUMN_STYLE}
      {...drop.handlers}
    >
      {header}
      <AgentChatProjectEvents
        key={input.documentId}
        documentId={input.documentId}
        refresh={projects.refresh}
      />
      <AgentChat.Provider
        composerRef={composerRef}
        value={{
          state: chat.state,
          actions: chat.actions,
          meta: {
            ...chat.meta,
            projects,
            resolveAttachmentPreview,
            requestComposer,
            renderComponent: (artifact) => (
              <AgentChatWorkspaceComponent
                key={artifact.id}
                artifact={artifact}
                documentId={input.documentId}
              />
            ),
            renderImageInspection: (sources, render) => (
              <AgentChatImageInspection
                scope={`${input.documentId}:${input.sessionId ?? 'draft'}`}
                sources={sources}
                read={async (source) => {
                  if (source.kind === 'file') {
                    const file = await service.readLocalFile({
                      documentId: input.documentId,
                      reference: source.file,
                    });
                    return file?.mediaType.startsWith('image/')
                      ? (file.previewUrl ?? null)
                      : null;
                  }
                  if (!input.sessionId) return null;
                  const image = await service.readLookImage({
                    sessionId: input.sessionId,
                    assetRef: source.assetRef,
                  });
                  return `data:${image.mediaType};base64,${image.base64}`;
                }}
              >
                {render}
              </AgentChatImageInspection>
            ),
            renderFileMention: (mention: AgentFileMention, localFiles) => {
              const number = Number(mention.id.slice(1));
              const attachment = {
                id: mention.id,
                name: mention.name,
                kind: mention.kind,
              };
              if (mention.source.kind !== 'local-file')
                return (
                  <AiInlineAttachment
                    attachment={{
                      ...attachment,
                      id: mention.source.attachmentId,
                    }}
                    number={number}
                    resolvePreview={resolveAttachmentPreview}
                  />
                );
              const path = mention.source.path;
              const reference = localFiles.find((file) => file.path === path);
              if (!reference) return null;
              if (reference.mediaType === 'inode/directory')
                return (
                  <AiInlineAttachment
                    attachment={{ ...attachment, kind: 'folder', path }}
                    number={number}
                  />
                );
              return (
                <LocalFile
                  workspaceId={input.documentId}
                  reference={reference}
                  render={(file) => (
                    <AiInlineAttachment
                      attachment={{
                        ...attachment,
                        path: file.path,
                        previewUrl: file.previewUrl,
                      }}
                      number={number}
                      resolvePreview={resolveAttachmentPreview}
                    />
                  )}
                />
              );
            },
            renderFile: (reference, alt) => (
              <LocalFile
                workspaceId={input.documentId}
                reference={reference}
                alt={alt}
              />
            ),
            renderLookImage: (assetRef, alt) => (
              <LookImage
                sessionId={input.sessionId}
                assetRef={assetRef}
                alt={alt}
              />
            ),
          },
        }}
      >
        <ReactProfilerBoundary id='agent-timeline'>
          <AgentChat.Timeline key={input.sessionId ?? 'draft'} />
        </ReactProfilerBoundary>
        {/* The composer keeps the conversation's side margin (the messages'
            12px edge) and stands as far off the bottom as the header does
            off the top. */}
        <div className='shrink-0 px-3 pb-3'>
          <ReactProfilerBoundary id='agent-composer'>
            <AgentChat.Composer />
          </ReactProfilerBoundary>
        </div>
      </AgentChat.Provider>
    </section>
  );
}
