import { Tooltip } from '@repo/ui-kit/overlays';
import { X } from '@repo/ui-kit/icons';
import {
  AiAttachmentTrigger,
  AiAttachmentIcon,
  useAttachmentThumbnail,
  type ResolveAttachmentPreview,
} from './AiAttachmentTrigger';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

export interface AiAttachmentChipProps {
  readonly attachment: AiAttachmentRef;
  /** Its place among the draft's attachments: the `#n` the text shows for it, where it does. */
  readonly number?: number;
  readonly resolvePreview?: ResolveAttachmentPreview;
  readonly onRemove?: (attachmentId: string) => void;
}

/**
 * An attachment in the composer's tray: a clear thumbnail (the file's icon
 * when there is no picture) marked `#n`, the mark the text shows for it,
 * and a remove control on hover. The name is the button's and the tooltip's.
 */
export function AiAttachmentChip({
  attachment,
  number,
  onRemove,
  resolvePreview,
}: AiAttachmentChipProps) {
  const thumbnail = useAttachmentThumbnail(attachment, resolvePreview);
  return (
    <li className='group relative flex shrink-0'>
      <AiAttachmentTrigger
        attachment={attachment}
        resolvePreview={resolvePreview}
        className='group/tile relative flex h-[52px] w-[68px] cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-border/50 bg-app-control-hover text-app-label-faint transition-[border-color] hover:border-border focus-visible:outline-2 focus-visible:outline-foreground'
      >
        {thumbnail.src ? (
          // Decorative: the button around it is named for the file.
          <img
            src={thumbnail.src}
            alt=''
            decoding='async'
            draggable={false}
            onError={thumbnail.onError}
            className='size-full object-cover'
          />
        ) : (
          <AiAttachmentIcon attachment={attachment} size={18} />
        )}
        {number === undefined ? null : (
          <span
            aria-hidden='true'
            className='absolute bottom-1 left-1 rounded-[5px] bg-app-inverted/80 px-1 text-caption leading-4 font-medium text-app-inverted-foreground tabular-nums'
          >
            #{number}
          </span>
        )}
      </AiAttachmentTrigger>
      {onRemove ? (
        <Tooltip label={`Remove ${attachment.name}`}>
          <button
            type='button'
            aria-label={`Remove ${attachment.name}`}
            onClick={() => onRemove(attachment.id)}
            className='absolute -top-1.5 -right-1.5 flex size-[18px] cursor-pointer items-center justify-center rounded-full bg-app-inverted text-app-inverted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100'
          >
            <X aria-hidden='true' size={10} strokeWidth={2} />
          </button>
        </Tooltip>
      ) : null}
    </li>
  );
}
