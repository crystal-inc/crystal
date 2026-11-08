import type { ReactNode, RefObject } from 'react';
import type { AgentFileMention } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { AiInlineAttachment } from '@/features/editor/ui/ai/AiInlineAttachment';
import { resolveAgentAttachmentPreview } from '@/features/agent/application/resolveAgentAttachmentPreview';
import type { ResolveAttachmentPreview } from '@/features/editor/ui/ai/AiAttachmentTrigger';
import { useCanvasChatReferences } from '@/features/editor/ui/ai/composer/useCanvasChatReferences';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { AGENT_LOOK_IMAGE_ALT } from '@/features/ai-agent/domain/aiNotices';
import { useAgentChat } from '@/features/agent/hooks/useAgentChat';
import type { UseAgentChatInput } from '@/features/agent/hooks/useAgentChatCore';
import { useAgentLookImage } from '@/features/agent/queries/useAgentLookImage';
import { AgentChat } from '@/features/editor/ui/agent-chat/AgentChat';
import { useAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { AgentChatImageInspection } from '@/features/editor/ui/agent-chat/AgentChatImageInspection';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { AgentChatProjectEvents } from '@/features/editor/core/code-projects/AgentChatProjectEvents';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { ProjectConnection } from '@/features/editor/ui/code-projects/ProjectConnection';
import { AgentChatWorkspaceComponent } from '@/features/editor/ui/agent-chat/cards/AgentChatWorkspaceComponent';
import { AgentChatFile } from '@/features/editor/ui/agent-chat/AgentChatFile';
import {
  useAgentLocalFile,
  type AgentFileReference,
} from '@/features/agent/queries/useAgentLocalFile';
import { getClientHost } from '@/platform';

function containsViewportPosition(
  element: HTMLElement | null,
  position: Readonly<{ x: number; y: number }>,
): boolean {
  if (!element) return false;
  const bounds = element.getBoundingClientRect();
  return (
    position.x >= bounds.left &&
    position.x <= bounds.right &&
    position.y >= bounds.top &&
    position.y <= bounds.bottom
  );
}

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
  onOpenCodeMode,
  onOpenDesignMode,
  ...input
}: UseAgentChatInput & {
  editorRef?: RefObject<AiPromptEditorHandle | null>;
  onOpenCodeMode?: () => void;
  onOpenDesignMode?: () => void;
}) {
  const chat = useAgentChat(input);
  const projects = useWorkspaceProjects(input.documentId);
  const document = useOptionalWorkspaceDoc();
  const [projectSource, setProjectSource] = useState<{
    document: WorkspaceDoc;
    ownerId: string | null;
    add?: true;
  } | null>(null);
  const openProjectDialog =
    projects.available && document?.id === input.documentId
      ? (add?: true) => {
          if (getCurrentDoc() === document)
            setProjectSource({ document, ownerId: projects.ownerId, add });
        }
      : undefined;
  const service = useAgentSessionService();
  const localComposerRef = useRef<AiPromptEditorHandle>(null);
  const composerRef = editorRef ?? localComposerRef;
  useCanvasChatReferences(composerRef);
  const panelRef = useRef<HTMLElement>(null);
  const [dropActive, setDropActive] = useState(false);
  const addPickedFiles = chat.actions.addPickedFiles;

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

  useMountEffect(() => {
    const fileHost = getClientHost().files;
    if (!fileHost.subscribeLocalFileDrag) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void fileHost
      .subscribeLocalFileDrag((event) => {
        if (!active) return;
        // The on-device agent takes no attachments, so a drop is not offered.
        if (service.attachmentsAvailable?.(input.documentId) === false) return;
        if (event.type === 'leave') {
          setDropActive(false);
          return;
        }
        const inside = containsViewportPosition(
          panelRef.current,
          event.position,
        );
        if (event.type === 'drop') {
          setDropActive(false);
          if (inside) {
            const attached = addPickedFiles(event.picked ?? []);
            if (attached)
              composerRef.current?.insertAttachments(attached, event.position);
          }
          return;
        }
        setDropActive(inside);
      })
      .then(
        (stop) => {
          if (active) unsubscribe = stop;
          else stop();
        },
        () => undefined,
      );
    return () => {
      active = false;
      unsubscribe?.();
    };
  });
  return (
    <section
      ref={panelRef}
      aria-label='AI conversation'
      className='relative flex min-h-0 flex-1 flex-col'
    >
      <AgentChatProjectEvents
        key={input.documentId}
        documentId={input.documentId}
        refresh={projects.refresh}
      />
      {projectSource &&
      projectSource.document === document &&
      projectSource.ownerId === projects.ownerId ? (
        <ProjectConnection
          placement='dialog'
          document={projectSource.document}
          batch={
            projectSource.add
              ? {
                  projects: projects.projects,
                  importing: projects.importing,
                  enqueue: projects.enqueueImports,
                }
              : undefined
          }
          onClose={() => setProjectSource(null)}
          onChooseLocal={() => {
            setProjectSource(null);
            if (getCurrentDoc() !== document) return;
            void projects.pickProject().catch(() => undefined);
          }}
        />
      ) : null}
      <AgentChat.Provider
        composerRef={composerRef}
        value={{
          ...chat,
          meta: {
            ...chat.meta,
            projects,
            onConnectProject: openProjectDialog
              ? () => openProjectDialog(true)
              : undefined,
            resolveAttachmentPreview,
            renderComponent: (artifact) => (
              <AgentChatWorkspaceComponent
                key={artifact.id}
                artifact={artifact}
                documentId={input.documentId}
                onOpenCodeMode={onOpenCodeMode}
                onOpenDesignMode={onOpenDesignMode}
                onConnectProject={
                  projects.available ? projects.connectFolder : undefined
                }
                onConnectRepository={projects.connectRepository}
                onChooseProject={
                  openProjectDialog ? () => openProjectDialog() : undefined
                }
                connectedProject={projects.projects.find(
                  (project) => project.connected,
                )}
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
        <AgentChat.Timeline key={input.sessionId ?? 'draft'} />
        {/* The composer keeps the conversation's side margin (the messages'
            12px edge) and stands as far off the bottom as the header does
            off the top. */}
        <div className='shrink-0 px-3 pb-3'>
          <AgentChat.Composer />
        </div>
      </AgentChat.Provider>
      {dropActive ? (
        <div
          role='status'
          aria-label='Drop files to attach'
          className='pointer-events-none absolute inset-2 z-[70] flex items-center justify-center rounded-xl border-2 border-dashed border-foreground bg-app-surface-bg'
        >
          <span className='rounded-[12px] bg-app-inverted px-4 py-2 text-title font-medium text-app-inverted-foreground'>
            Drop files to attach
          </span>
        </div>
      ) : null}
    </section>
  );
}
