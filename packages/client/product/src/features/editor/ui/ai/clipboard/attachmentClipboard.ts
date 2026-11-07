import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { ResolveAttachmentPreview } from '../AiAttachmentTrigger';

/** A sent attachment can be read lazily through the same authorized preview resolver. */
export function clipboardAttachment(
  attachment: AiAttachmentRef,
  resolve?: ResolveAttachmentPreview,
): AiAttachmentRef {
  if (
    attachment.file ||
    attachment.path ||
    attachment.kind === 'link' ||
    (!resolve && !attachment.previewUrl)
  )
    return attachment;
  return {
    ...attachment,
    file: {
      name: attachment.name,
      size: 0,
      async toFile() {
        const source = resolve
          ? await resolve(attachment)
          : { src: attachment.previewUrl! };
        if (!source || ('kind' in source && source.kind === 'external'))
          throw new Error('ATTACHMENT_UPLOAD_UNREADABLE');
        const response = await fetch(source.src);
        if (!response.ok) throw new Error('ATTACHMENT_UPLOAD_UNREADABLE');
        const blob = await response.blob();
        return new File([blob], attachment.name, { type: blob.type });
      },
    },
  };
}
