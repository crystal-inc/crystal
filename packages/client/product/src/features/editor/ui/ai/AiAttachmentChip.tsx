import { Tooltip } from '@repo/ui-kit/overlays';
import { X } from '@repo/ui-kit/icons';
import {
  AiAttachmentTrigger,
  AiAttachmentIcon,
  type ResolveAttachmentPreview,
} from './AiAttachmentTrigger';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

export interface AiAttachmentChipProps {
  readonly attachment: AiAttachmentRef;
  readonly resolvePreview?: ResolveAttachmentPreview;
  readonly onRemove?: (attachmentId: string) => void;
}

/** A file icon and name with a remove control that appears on hover. */
export function AiAttachmentChip({
  attachment,
  onRemove,
  resolvePreview,
}: AiAttachmentChipProps) {
  return (
    <li className='group flex h-6 min-w-0 max-w-[132px] shrink-0 items-center gap-1.5 rounded-[7px] pl-1 pr-0.5 text-label font-[420] text-app-label-faint transition-colors hover:bg-app-control-hover'>
      <AiAttachmentTrigger
        attachment={attachment}
        resolvePreview={resolvePreview}
        className='flex min-w-0 cursor-pointer items-center gap-1.5 text-inherit'
      >
        <AiAttachmentIcon
          attachment={attachment}
          size={12}
          className='ml-0.5 shrink-0'
        />
        <span className='truncate'>{attachment.name}</span>
      </AiAttachmentTrigger>
      {onRemove ? (
        <Tooltip label={`Remove ${attachment.name}`}>
          <button
            type='button'
            aria-label={`Remove ${attachment.name}`}
            onClick={() => onRemove(attachment.id)}
            className='flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-app-label-faint opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100'
          >
            <X aria-hidden='true' size={10} strokeWidth={2} />
          </button>
        </Tooltip>
      ) : null}
    </li>
  );
}
