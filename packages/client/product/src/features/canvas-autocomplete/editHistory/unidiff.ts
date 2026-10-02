import { printOpenTag, type CrystalNode } from '@repo/crystal-format';

const FILE = 'design.crystal';

/** Locate the actual printed line; the open tag is unique because node ids are unique. */
function nodeLine(
  text: string,
  node: CrystalNode,
): { number: number; text: string } | null {
  const at = text.indexOf(printOpenTag(node));
  if (at < 0) return null;
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const end = text.indexOf('\n', at);
  return {
    number: text.slice(0, start).split('\n').length,
    text: text.slice(start, end < 0 ? text.length : end),
  };
}

/** One-line unidiff from two revisions of the same canonical design.crystal. */
export function attrUnidiff(
  beforeText: string,
  afterText: string,
  before: CrystalNode,
  after: CrystalNode,
): string | null {
  const oldLine = nodeLine(beforeText, before);
  const newLine = nodeLine(afterText, after);
  if (!oldLine || !newLine) return null;
  return [
    `--- ${FILE}`,
    `+++ ${FILE}`,
    `@@ -${oldLine.number},1 +${newLine.number},1 @@`,
    `-${oldLine.text}`,
    `+${newLine.text}`,
  ].join('\n');
}
