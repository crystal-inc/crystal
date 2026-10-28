import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import {
  AiAttachmentTrigger,
  AiAttachmentIcon,
  type ResolveAttachmentPreview,
} from './AiAttachmentTrigger';

/** One inline file reference for the composer and sent messages. */
export function AiInlineAttachment({
  attachment,
  number,
  resolvePreview,
}: {
  attachment: AiAttachmentRef;
  number: number;
  resolvePreview?: ResolveAttachmentPreview;
}) {
  return (
    <AiAttachmentTrigger
      attachment={attachment}
      mode='inline'
      resolvePreview={resolvePreview}
      className='mx-0.5 inline-flex cursor-pointer items-baseline gap-0.5 whitespace-nowrap text-app-label-faint border-b border-current/40'
    >
      <AiAttachmentIcon
        attachment={attachment}
        size={12}
        className='self-center'
      />
      <span>{number}</span>
    </AiAttachmentTrigger>
  );
}
