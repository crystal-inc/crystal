import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

/** Draft-only references keep identity when files are removed or reordered. */
export const attachmentReference = (id: string): string =>
  `[[attachment:${id}]]`;

export function splitAgentDraft(
  text: string,
): readonly (string | { id: string })[] {
  const result: (string | { id: string })[] = [];
  let end = 0;
  for (const match of text.matchAll(/\[\[attachment:([^\]\n]+)\]\]/g)) {
    if (match.index > end) result.push(text.slice(end, match.index));
    result.push({ id: match[1] });
    end = match.index + match[0].length;
  }
  if (end < text.length) result.push(text.slice(end));
  return result;
}

function resolveDraftReferences(
  text: string,
  attachments: readonly AiAttachmentRef[],
  format: (file: AiAttachmentRef, index: number) => string,
): string {
  return splitAgentDraft(text)
    .map((part) => {
      if (typeof part === 'string') return part;
      const index = attachments.findIndex((file) => file.id === part.id);
      const file = attachments[index];
      return file ? format(file, index) : '';
    })
    .join('');
}

/** Plain-text clipboard fallback retains the file name outside the application. */
export function agentDraftText(
  text: string,
  attachments: readonly AiAttachmentRef[],
): string {
  return resolveDraftReferences(
    text,
    attachments,
    (file, index) => `[${index + 1}: ${file.name}]`,
  );
}

/** Stored message aliases correspond to the ordered file-mention metadata. */
export function agentMessageText(
  text: string,
  attachments: readonly AiAttachmentRef[],
): string {
  return resolveDraftReferences(
    text,
    attachments,
    (_file, index) => `[F${index + 1}]`,
  );
}

export function removeDraftAttachment(text: string, id: string): string {
  return text.split(attachmentReference(id)).join('');
}
