import { printOpenTag, type CrystalNode } from '@repo/crystal-format';

const FILE = 'design.crystal';

/** One-line unified diff of a node's open tag — the shape the edit endpoint's history expects. */
export function attrUnidiff(before: CrystalNode, after: CrystalNode): string {
  return [
    `--- ${FILE}`,
    `+++ ${FILE}`,
    '@@ -1 +1 @@',
    `-${printOpenTag(before)}`,
    `+${printOpenTag(after)}`,
  ].join('\n');
}
