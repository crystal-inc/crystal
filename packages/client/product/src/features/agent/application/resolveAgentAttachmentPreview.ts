import type { AgentSessionService } from './agentSessionService';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AttachmentPreviewSource } from '@/features/editor/ui/ai/AiAttachmentTrigger';
import { filePreviewKind } from '@/shared/file-preview/filePreviewKind';

export async function resolveAgentAttachmentPreview(
  service: Pick<
    AgentSessionService,
    | 'drafts'
    | 'readAttachment'
    | 'readLocalFile'
    | 'openLocalFile'
    | 'registerPickedFile'
  >,
  context: { readonly documentId: string; readonly sessionId: string | null },
  attachment: AiAttachmentRef,
): Promise<AttachmentPreviewSource | null> {
  if (attachment.kind === 'folder') return null;
  if (!attachment.path && attachment.file && attachment.kind !== 'link') {
    const kind = filePreviewKind(
      attachment.name,
      attachment.file.mediaType,
      attachment.file.size,
    );
    if (!kind) return null;
    const src = await service.drafts
      .get(context.documentId, context.sessionId)
      .resolvePreview(attachment);
    return src ? { kind, src } : null;
  }
  if (!attachment.path) {
    if (!context.sessionId || attachment.kind === 'link') return null;
    const file = await service.readAttachment({
      sessionId: context.sessionId,
      attachmentId: attachment.id,
    });
    const kind = filePreviewKind(file.name, file.mediaType);
    return kind
      ? { kind, src: `data:${file.mediaType};base64,${file.base64}` }
      : null;
  }
  // Unsent picker files have not passed through sendMessage's registration yet.
  const file = attachment.file
    ? await service.registerPickedFile({
        documentId: context.documentId,
        path: attachment.path,
      })
    : await service.readLocalFile({
        documentId: context.documentId,
        reference: { path: attachment.path },
      });
  if (!file) return null;
  const kind = filePreviewKind(file.name, file.mediaType, file.byteLength);
  const openExternal =
    file.canOpenExternally === true
      ? () =>
          service.openLocalFile({
            documentId: context.documentId,
            reference: file,
          })
      : undefined;
  if (kind && file.previewUrl)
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
          documentId: context.documentId,
          reference: file,
        }),
    };
  return null;
}
