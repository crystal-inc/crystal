import { useState } from 'react';
import { File, ImageIcon, X } from '@repo/ui-kit/icons';
import type { AiAttachmentRef } from '@/features/editor/templates/primary/WorkSpaceContext';

export interface AiAttachmentPreviewProps {
  readonly attachment: AiAttachmentRef;
  readonly removable?: boolean;
  readonly onRemove?: (attachmentId: string) => void;
}

/** Compact, local-only representation of an attachment in the AI chat UI. */
export function AiAttachmentPreview({
  attachment,
  removable = false,
  onRemove,
}: AiAttachmentPreviewProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const isImagePreview =
    attachment.kind === 'image' && attachment.previewUrl && !imageFailed;

  return (
    <div
      title={attachment.path}
      className={
        attachment.kind === 'file'
          ? 'relative flex h-14 max-w-40 shrink-0 items-center gap-2 rounded-md bg-app-control-hover px-2 text-foreground'
          : 'relative h-14 w-14 shrink-0 overflow-hidden rounded-md bg-app-control-hover'
      }
    >
      {isImagePreview ? (
        <img
          src={attachment.previewUrl}
          alt={attachment.name}
          onError={() => setImageFailed(true)}
          className='size-14 object-cover'
        />
      ) : attachment.kind === 'image' ? (
        <div
          role='img'
          aria-label={`Image file ${attachment.name}`}
          className='flex size-14 items-center justify-center text-foreground-subtle'
        >
          <ImageIcon aria-hidden='true' size={20} strokeWidth={1.7} />
        </div>
      ) : (
        <>
          <File aria-hidden='true' size={20} strokeWidth={1.7} />
          <span className='min-w-0 truncate text-label'>{attachment.name}</span>
        </>
      )}
      {removable ? (
        <button
          type='button'
          aria-label={`Remove ${attachment.name}`}
          title={`Remove ${attachment.name}`}
          onClick={() => onRemove?.(attachment.id)}
          className='absolute right-1 top-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-app-inverted text-app-inverted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted'
        >
          <X aria-hidden='true' size={12} strokeWidth={1.7} />
        </button>
      ) : null}
    </div>
  );
}
