import { splitCanvasReferences } from '@repo/api-contracts';

/**
 * A session's title as a reader sees it. The server titles a session from its first message,
 * whose canvas references are stored as `[label](crystal-node:…)` — and a title cut to length can
 * end inside one. Both read as their label alone, the way the chat draws them.
 */
export function agentSessionDisplayTitle(title: string): string {
  // A chip is its own word in the chat; as text, its label needs the space.
  const text = splitCanvasReferences(title)
    .map((part) => (typeof part === 'string' ? part : ` ${part.label} `))
    .join('')
    // A reference the cut left open: keep its label, drop the target.
    .replace(/\[((?:\\[\\[\]]|[^\\[\]\n])+)\]\(crystal-node:[^)]*$/, '$1')
    .replace(/\\([\\[\]])/g, '$1');
  return text.replace(/\s+/g, ' ').trim();
}
