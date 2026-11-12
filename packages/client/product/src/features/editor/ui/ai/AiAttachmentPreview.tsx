import { Tooltip } from '@repo/ui-kit/overlays';
import { FilePreview } from '@/shared/file-preview/FilePreview';
import { useState } from 'react';
import { ImageIcon, X } from '@repo/ui-kit/icons';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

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
  const previewUrl =
    attachment.kind === 'image' && !imageFailed
      ? attachment.previewUrl
      : undefined;

  return (
    <div className='relative size-[84px] shrink-0 overflow-hidden rounded-md border border-border/60 bg-app-control-hover'>
      <Tooltip
        description={attachment.path ?? attachment.url ?? attachment.name}
      >
        <div className='flex size-full items-center justify-center'>
          {previewUrl ? (
            <FilePreview
              src={previewUrl}
              alt={attachment.name}
              onError={() => setImageFailed(true)}
              className='size-[84px] object-cover'
            />
          ) : attachment.kind === 'image' ? (
            <div
              role='img'
              aria-label={`Image file ${attachment.name}`}
              className='flex size-[84px] items-center justify-center text-foreground-subtle'
            >
              <ImageIcon aria-hidden='true' size={20} strokeWidth={1.7} />
            </div>
          ) : (
            <span className='w-full truncate px-2 text-center text-label text-foreground'>
              {attachment.name}
            </span>
          )}
        </div>
      </Tooltip>
      {removable ? (
        <Tooltip label={`Remove ${attachment.name}`}>
          <button
            type='button'
            aria-label={`Remove ${attachment.name}`}
            onClick={() => onRemove?.(attachment.id)}
            className='absolute right-1 top-1 flex size-5 cursor-pointer items-center justify-center rounded-md bg-app-inverted text-app-inverted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted'
          >
            <X aria-hidden='true' size={12} strokeWidth={1.7} />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}
