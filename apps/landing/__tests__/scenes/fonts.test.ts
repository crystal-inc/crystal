import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PUBLIC = join(__dirname, '../../public');
const scenes = readdirSync(join(PUBLIC, 'scenes')).filter((name) =>
  name.endsWith('.html'),
);

describe('the fonts of the built scenes', () => {
  it.each(scenes)('%s names only files the landing serves', (name) => {
    const page = readFileSync(join(PUBLIC, 'scenes', name), 'utf8');
    const faces = page.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    expect(faces.length).toBeGreaterThan(0);

    for (const face of faces) {
      const url = /url\(['"]?([^'")]+)/.exec(face)?.[1] ?? '';
      const { pathname } = new URL(
        url,
        `https://crystal.design/scenes/${name}`,
      );
      expect(existsSync(join(PUBLIC, pathname)), pathname).toBe(true);
      // Else a symbol the system draws would load the whole font for itself.
      expect(face).toContain('unicode-range');
    }
  });
});
