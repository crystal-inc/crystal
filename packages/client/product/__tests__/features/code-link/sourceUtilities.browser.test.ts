import { describe, expect, it } from 'vitest';
import type { WebSourceScreen } from '@repo/code-link/source-web';
import { resolveSourceUtilities } from '@/features/code-link/application/sourceUtilities';

const source = { file: 'App.svelte', start: 0, end: 20 };
function screen(css: string, classes: string): WebSourceScreen {
  return {
    file: source.file,
    title: 'App',
    styles: [css],
    nodes: [
      {
        tag: 'main',
        source,
        children: [{ tag: 'h1', source, attrs: { class: classes } }],
      },
    ],
  };
}

describe('source layout utilities', () => {
  it('builds authored classes, variants, theme tokens and applied utility declarations', async () => {
    const issues: string[] = [];
    const input = screen(
      '@import "tailwindcss"; @theme { --color-brand: #6048fa; } .title { @apply font-bold; }',
      'title p-6 text-brand md:grid hover:underline',
    );
    const result = await resolveSourceUtilities(input, (m) => issues.push(m));
    const css = result.styles.join('\n');
    expect(issues).toEqual([]);
    expect(css).toContain('.p-6');
    expect(css).toContain('--color-brand: #6048fa');
    expect(css).toContain('color: var(--color-brand)');
    expect(css).toContain('.hover\\:underline');
    expect(css).toContain('.md\\:grid');
    expect(css).toMatch(/\.title\s*\{[^}]*font-weight/);
    expect(issues).toEqual([]);
  });

  it('accepts a legacy utilities entry and skips config, plugin and source expansion directives', async () => {
    const issues: string[] = [];
    const result = await resolveSourceUtilities(
      screen(
        '@tailwind utilities; @plugin "./plugin.js"; @config "./config.js"; @source inline("xx-{1..12}");',
        'p-6',
      ),
      (m) => issues.push(m),
    );
    expect(result.styles[0]).toContain('padding: calc(var(--spacing) * 6)');
    expect(result.styles[0]).not.toContain('plugin.js');
    expect(issues).toHaveLength(4);
  });

  it('leaves standard CSS untouched', async () => {
    const plain = screen('.title { font-size: 40px; }', 'title');
    expect(await resolveSourceUtilities(plain, () => {})).toBe(plain);
  });
});
