import type { CrystalTextDoc } from '@repo/crystal-format';

/** A text doc with one run longer than `canonicalJsonStringify`'s default 16 384-code-unit field. */
export function longTextDoc(letter: string): CrystalTextDoc {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: letter.repeat(20_000) }],
      },
    ],
  };
}
