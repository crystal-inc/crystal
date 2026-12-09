import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compile } from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The app-wide selection block lives in `@layer base` so a region that holds
 * readable prose can opt back out with the `select-text` utility — which is how
 * the AI transcript stays copyable. That claim is about the CASCADE, and the
 * package's own browser tests cannot check it: they import `index.css` through a
 * Vite pipeline with no Tailwind plugin, so no utility is generated there at all
 * and `@layer base` faces no competition. Compiling with the real engine, as
 * `apps/web` does, is what actually pins it.
 */

const require = createRequire(import.meta.url);
const STYLESHEET = new URL('../../src/styles/index.css', import.meta.url);

async function loadStylesheet(id: string, base: string) {
  const twRoot = path.dirname(require.resolve('tailwindcss/package.json'));
  const file = id.startsWith('tailwindcss')
    ? path.join(
        twRoot,
        id === 'tailwindcss' ? 'index.css' : id.slice('tailwindcss/'.length),
      )
    : path.resolve(base, id);
  return {
    path: file,
    base: path.dirname(file),
    content: readFileSync(file, 'utf8'),
  };
}

/** The `@layer` block a byte offset sits inside, or null at top level. */
function enclosingLayer(css: string, index: number): string | null {
  let layer: string | null = null;
  for (let i = 0; i < index; i++) {
    if (!css.startsWith('@layer ', i)) continue;
    const open = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    // `@layer a, b;` declares order and has no block — skip it.
    if (open !== -1 && (semi === -1 || open < semi)) {
      layer = css.slice(i + '@layer '.length, open).trim();
    }
  }
  return layer;
}

describe('app-wide text selection, compiled', () => {
  let css: string;

  beforeAll(async () => {
    const source = readFileSync(STYLESHEET, 'utf8');
    const compiler = await compile(source, {
      base: path.dirname(STYLESHEET.pathname),
      loadStylesheet,
    });
    css = compiler.build(['select-text']);
  });

  it('declares base before utilities, so a utility outranks the block', () => {
    const order = css.match(/@layer ([^;{]*);/)?.[1] ?? '';
    const names = order.split(',').map((name) => name.trim());
    expect(names.indexOf('base')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('base')).toBeLessThan(names.indexOf('utilities'));
  });

  it('puts the body block in the base layer', () => {
    const at = css.search(/\bbody\s*\{[^}]*user-select:\s*none/);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(enclosingLayer(css, at)).toBe('base');
  });

  it('emits select-text as a utility, which is the AI transcript opt-out', () => {
    const at = css.search(/\.select-text\s*\{/);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(css.slice(at, css.indexOf('}', at))).toMatch(/user-select:\s*text/);
    expect(enclosingLayer(css, at)).toBe('utilities');
  });
});
