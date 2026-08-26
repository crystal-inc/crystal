import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const styles = readFileSync(
  new URL('../../src/styles/index.css', import.meta.url),
  'utf8',
);

/** The declared value of a custom property, with whitespace collapsed. */
function tokenValue(name: string): string {
  const match = styles.match(new RegExp(`${name}:([^;]*);`));
  if (!match) throw new Error(`No \`${name}\` declaration in index.css`);
  return match[1].replace(/\s+/g, ' ').trim();
}

/** The font stack as a list of family names, quotes stripped. */
function fontFamilies(name: string): string[] {
  return tokenValue(name)
    .split(',')
    .map((family) => family.trim().replace(/^["']|["']$/g, ''));
}

describe('UI typography', () => {
  it('leads the chrome font stack with the Apple system fonts', () => {
    // Native + macOS-browser chrome should look like the OS, so the platform
    // fonts come first. Asserting order, not the exact literal, keeps the test
    // from breaking every time a fallback is added.
    expect(fontFamilies('--font-sans').slice(0, 2)).toEqual([
      '-apple-system',
      'BlinkMacSystemFont',
    ]);
  });

  it('keeps a real fallback chain for non-Apple targets', () => {
    const families = fontFamilies('--font-sans');

    // The web build runs on Windows/Linux too — dropping straight to the
    // generic `sans-serif` there would leave the chrome unstyled.
    expect(families).toContain('Inter');
    expect(families.some((family) => family.startsWith('ui-sans-serif'))).toBe(
      true,
    );
    expect(families.at(-1)).toBe('sans-serif');
  });

  it('uses the Codex-sized 12–14 px scale for app chrome', () => {
    expect([
      tokenValue('--text-caption'),
      tokenValue('--text-label'),
      tokenValue('--text-section-label'),
      tokenValue('--text-menu-item'),
      tokenValue('--text-title'),
    ]).toEqual(['12px', '13px', '13px', '14px', '14px']);
  });

  it('uses the Codex-like base font weight', () => {
    expect(styles).toMatch(
      /body\s*\{[^}]*font-family:\s*var\(--font-sans\);[^}]*font-weight:\s*445;/s,
    );
  });

  it('exposes the app chrome colours in both themes', () => {
    // Every `--color-app-*` alias must resolve in light AND dark, or the
    // docked shell renders unstyled in one of them.
    const aliases = [
      ...styles.matchAll(/--color-app-[\w-]+:\s*var\((--[\w-]+)\)/g),
    ].map((match) => match[1]);
    expect(aliases.length).toBeGreaterThan(0);

    const darkBlock = styles.slice(styles.indexOf('.dark'));
    for (const token of aliases) {
      expect(styles, `${token} must have a light value`).toMatch(
        new RegExp(`\\n\\s*${token}:`),
      );
      expect(darkBlock, `${token} must have a dark value`).toMatch(
        new RegExp(`\\n\\s*${token}:`),
      );
    }
  });
});
