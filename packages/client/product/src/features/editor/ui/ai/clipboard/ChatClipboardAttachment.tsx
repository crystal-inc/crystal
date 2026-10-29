import { useCallback, useMemo, type ReactNode } from 'react';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { ResolveAttachmentPreview } from '../AiAttachmentTrigger';
import { clipboardAttachment } from './attachmentClipboard';
import { registerChatClipboardNode } from './chatClipboardNodes';

/** A shared clipboard adapter for inline references and rendered chat media. */
export function ChatClipboardAttachment({
  attachment,
  resolvePreview,
  children,
}: {
  attachment: AiAttachmentRef;
  resolvePreview?: ResolveAttachmentPreview;
  children: ReactNode;
}) {
  const node = useMemo(
    () => ({
      type: 'attachment',
      attrs: {
        id: attachment.id,
        file: clipboardAttachment(attachment, resolvePreview),
      },
      text: `[${attachment.name}]`,
    }),
    [attachment, resolvePreview],
  );
  const bind = useCallback(
    (element: HTMLSpanElement | null) =>
      element ? registerChatClipboardNode(element, node) : undefined,
    [node],
  );
  return <span ref={bind}>{children}</span>;
}
