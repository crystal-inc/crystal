import {
  splitCanvasReferences,
  type AgentFileMention,
  type CanvasReference,
} from '@repo/api-contracts';

/** Only explicit message metadata turns an alias into a file control. */
export function splitAgentMessageMentions(
  text: string,
  mentions: readonly AgentFileMention[],
): readonly (string | AgentFileMention | CanvasReference)[] {
  const byId = new Map(mentions.map((mention) => [mention.id, mention]));
  const parts: (string | AgentFileMention | CanvasReference)[] = [];
  const used = new Set<string>();
  for (const part of splitCanvasReferences(text)) {
    if (typeof part !== 'string') {
      parts.push(part);
      continue;
    }
    let end = 0;
    for (const match of part.matchAll(/\[(F[1-9][0-9]{0,2})\]/g)) {
      const mention = byId.get(match[1]);
      if (!mention) continue;
      if (match.index > end) parts.push(part.slice(end, match.index));
      parts.push(mention);
      used.add(mention.id);
      end = match.index + match[0].length;
    }
    if (end < part.length) parts.push(part.slice(end));
  }
  for (const mention of mentions)
    if (!used.has(mention.id)) parts.push(' ', mention);
  return parts;
}
