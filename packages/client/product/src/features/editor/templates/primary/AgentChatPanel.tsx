import type { ReactNode } from 'react';
import type { AgentFileMention } from '@repo/api-contracts';
import { AiInlineAttachment } from '@/features/editor/ui/ai/AiInlineAttachment';
import { filePreviewKind } from '@/shared/file-preview/filePreviewKind';
import type { ResolveAttachmentPreview } from '@/features/editor/ui/ai/AiAttachmentTrigger';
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
  if (!query.data) return null;
  if (render) return render(query.data);
  return (
    <AgentChatFile
      key={query.data.previewUrl}
      file={query.data}
      alt={alt}
      refresh={async () => (await query.refetch()).data ?? null}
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
export function AgentChatPanel(input: UseAgentChatInput) {
  const chat = useAgentChat(input);
  const service = useAgentSessionService();
  const composerRef = useRef<AiPromptEditorHandle>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [dropActive, setDropActive] = useState(false);
  const addPickedFiles = chat.actions.addPickedFiles;

  const resolveAttachmentPreview = useCallback<ResolveAttachmentPreview>(
    async (attachment) => {
      if (!attachment.path) {
        if (!input.sessionId || attachment.kind === 'link') return null;
        const file = await service.readAttachment({
          sessionId: input.sessionId,
          attachmentId: attachment.id,
        });
        const kind = filePreviewKind(file.name, file.mediaType);
        return kind
          ? { kind, src: `data:${file.mediaType};base64,${file.base64}` }
          : null;
      }
      const file = await service.readLocalFile({
        documentId: input.documentId,
        reference: { path: attachment.path },
      });
      if (!file) return null;
      const kind = filePreviewKind(file.name, file.mediaType, file.byteLength);
      const openExternal =
        file.canOpenExternally === true
          ? () =>
              service.openLocalFile({
                documentId: input.documentId,
                reference: file,
              })
          : undefined;
      if (kind)
        return {
          kind,
          src: file.previewUrl,
          posterUrl: file.posterUrl,
          openExternal,
        };
      if (file.canOpenExternally === true)
        return {
          kind: 'external',
          open: () =>
            service.openLocalFile({
              documentId: input.documentId,
              reference: file,
            }),
        };
      return null;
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
      <AgentChat.Provider
        composerRef={composerRef}
        value={{
          ...chat,
          meta: {
            ...chat.meta,
            resolveAttachmentPreview,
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
                      ? file.previewUrl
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
        <div className='shrink-0 px-1.5 pb-1.5 pt-1.5'>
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
