import { useState } from 'react';
import { File, ImageIcon, X } from '@repo/ui-kit/icons';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

export interface AiAttachmentChipProps {
  readonly attachment: AiAttachmentRef;
  readonly onRemove?: (attachmentId: string) => void;
}

/** One attachment as a single-line chip: a small thumbnail or icon, its name,
 *  and a remove control that shows on hover. */
export function AiAttachmentChip({
  attachment,
  onRemove,
}: AiAttachmentChipProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const thumbnail =
    attachment.kind === 'image' && attachment.previewUrl && !imageFailed;
  const Icon = attachment.kind === 'image' ? ImageIcon : File;

  return (
    <li
      title={attachment.path ?? attachment.url ?? attachment.name}
      className='group flex h-6 min-w-0 max-w-[132px] shrink-0 items-center gap-1.5 rounded-[7px] pl-1 pr-0.5 text-label font-[420] text-app-label-faint transition-colors hover:bg-app-control-hover'
    >
      {thumbnail ? (
        <img
          src={attachment.previewUrl}
          alt=''
          onError={() => setImageFailed(true)}
          className='size-4 shrink-0 rounded-[4px] object-cover shadow-[var(--app-split-pane-shadow)]'
        />
      ) : (
        <Icon aria-hidden='true' size={12} className='ml-0.5 shrink-0' />
      )}
      <span className='truncate'>{attachment.name}</span>
      {onRemove ? (
        <button
          type='button'
          aria-label={`Remove ${attachment.name}`}
          title={`Remove ${attachment.name}`}
          onClick={() => onRemove(attachment.id)}
          className='flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-app-label-faint opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100'
        >
          <X aria-hidden='true' size={10} strokeWidth={2} />
        </button>
      ) : null}
    </li>
  );
}
