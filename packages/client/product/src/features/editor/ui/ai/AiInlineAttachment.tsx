import { ChatInlineNode } from './inline/ChatInlineNode';
import { ChatClipboardAttachment } from './clipboard/ChatClipboardAttachment';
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
  const isTextFile =
    attachment.kind === 'file' && /\.txt$/i.test(attachment.name);
  return (
    <ChatInlineNode>
      <ChatClipboardAttachment
        attachment={attachment}
        resolvePreview={resolvePreview}
      >
        <AiAttachmentTrigger
          attachment={attachment}
          resolvePreview={resolvePreview}
          className='chat-inline-attachment-reference mx-0.5 inline-flex cursor-pointer items-baseline gap-0.5 whitespace-nowrap text-app-label-faint'
        >
          <AiAttachmentIcon
            attachment={attachment}
            size={12}
            className='self-center'
          />
          <span>
            {isTextFile ? 'TXT ' : ''}#{number}
          </span>
        </AiAttachmentTrigger>
      </ChatClipboardAttachment>
    </ChatInlineNode>
  );
}
