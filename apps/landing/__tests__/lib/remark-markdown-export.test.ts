import mdx from '@mdx-js/rollup';
import { describe, expect, it } from 'vitest';
import { MDX_OPTIONS } from '../../src/lib/mdx/options.mjs';

/** The `markdown` a body compiled as the site compiles it exports. */
async function markdownOf(source: string): Promise<string> {
  const { transform } = mdx(MDX_OPTIONS) as unknown as {
    transform: (source: string, id: string) => Promise<{ code: string }>;
  };
  const { code } = await transform(source, 'body.mdx');
  const literal = /export const markdown = ("(?:[^"\\]|\\.)*");/.exec(code);
  return JSON.parse(literal?.[1] ?? 'null');
}

describe('the Markdown of an MDX body', () => {
  it('is the file’s own text where the file is Markdown', async () => {
    const source = [
      '## Keys *and* `code`',
      '| A   | B |\n| --- | - |\n| 1   | 2 |',
      '```jsx\n<Steps x={1}>{/* kept */}</Steps>\n```',
      '- a [link](/docs#x)\n  - nested',
    ].join('\n\n');
    expect(await markdownOf(source)).toBe(source);
  });

  it('writes each component as Markdown would say it', async () => {
    expect(
      await markdownOf(
        "<Steps>\n\n1. Press <Kbd keys='⌘ K' />.\n2. Done\n\n</Steps>",
      ),
    ).toBe('1. Press `⌘ K`.\n2. Done');
    expect(
      await markdownOf(
        "<Callout kind='tip' title='Try it'>\n  One line\n  and another.\n\n  - a\n    - b\n</Callout>",
      ),
    ).toBe('> **Try it**\n>\n> One line\n> and another.\n>\n> - a\n>   - b');
    expect(
      await markdownOf(
        "<Figure\n  id='panel'\n  alt='The panel'\n  caption='A caption.'\n/>",
      ),
    ).toBe('![The panel](/docs/figures/panel.webp)\n\nA caption.');
    expect(
      await markdownOf(
        "<Related\n  pages={['editor/vectors', 'files/import']}\n/>",
      ),
    ).toBe('- [](/docs/editor/vectors)\n- [](/docs/files/import)');
  });

  it('leaves out comments and exports', async () => {
    expect(
      await markdownOf('export const a = 1;\n\nText{/* note */} here'),
    ).toBe('Text here');
    expect(await markdownOf("A space{' '}\nkept")).toBe('A space \nkept');
  });

  it('fails the build on what it cannot write', async () => {
    await expect(markdownOf('<Video id="a" />')).rejects.toThrow(
      '<Video> has no Markdown',
    );
    await expect(markdownOf('Total: {1 + 1}')).rejects.toThrow(
      'has no Markdown',
    );
  });
});
