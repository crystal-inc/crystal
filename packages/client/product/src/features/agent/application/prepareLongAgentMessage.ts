import {
  AGENT_MAX_ATTACHMENTS,
  AGENT_MESSAGE_MAX_CHARS,
} from '@repo/api-contracts';
import { attachmentFromPickedFile } from '../domain/agentAttachments';

const MAX_COMPOSED_MESSAGE_CHARS = 1_048_576;

/** Longer drafts travel as text files so shipped readers can replay the same chat. */
export function prepareLongAgentMessage(text: string, attachmentCount: number) {
  const prompt = text.trim();
  if (prompt.length <= AGENT_MESSAGE_MAX_CHARS) return null;
  if (prompt.length > MAX_COMPOSED_MESSAGE_CHARS) {
    let characters = 0;
    for (const _character of prompt) {
      if (++characters > MAX_COMPOSED_MESSAGE_CHARS)
        throw new Error('AGENT_DRAFT_TOO_LONG');
    }
  }
  if (attachmentCount >= AGENT_MAX_ATTACHMENTS)
    throw new Error('AGENT_LONG_MESSAGE_NEEDS_ATTACHMENT_SLOT');

  const file = new File([prompt], 'Long message.txt', { type: 'text/plain' });
  return attachmentFromPickedFile({
    name: file.name,
    size: file.size,
    mediaType: file.type,
    toFile: async () => file,
  });
}
