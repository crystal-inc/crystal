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
          {/* The same mark the tray's thumbnail carries. */}
          <span>#{number}</span>
        </AiAttachmentTrigger>
      </ChatClipboardAttachment>
    </ChatInlineNode>
  );
}
