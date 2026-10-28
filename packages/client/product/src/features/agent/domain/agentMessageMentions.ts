import type { AgentFileMention } from '@repo/api-contracts';

/** Only explicit message metadata turns an alias into a file control. */
export function splitAgentMessageMentions(
  text: string,
  mentions: readonly AgentFileMention[],
): readonly (string | AgentFileMention)[] {
  const byId = new Map(mentions.map((mention) => [mention.id, mention]));
  const parts: (string | AgentFileMention)[] = [];
  let end = 0;
  for (const match of text.matchAll(/\[(F[1-9][0-9]{0,2})\]/g)) {
    const mention = byId.get(match[1]);
    if (!mention) continue;
    if (match.index > end) parts.push(text.slice(end, match.index));
    parts.push(mention);
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push(text.slice(end));
  const used = new Set(
    parts.flatMap((part) => (typeof part === 'string' ? [] : [part.id])),
  );
  for (const mention of mentions)
    if (!used.has(mention.id)) parts.push(' ', mention);
  return parts;
}
