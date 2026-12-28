import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCENES = join(import.meta.dirname, '../../public/scenes');
const pages = readdirSync(SCENES).filter((name) => name.endsWith('.html'));

const NO_LAYERS =
  /@supports\(font:-apple-system-body\)\{\*(?:,[^{}]*)?\{will-change:auto!important;?\}\}/;

// WebKit draws a promoted layer at the scene's full size times the pinch
// zoom, however small the landing shows it: with the scenes' layers promoted,
// iOS Safari ran out of memory on zooming in and closed the page.
describe('built scenes in WebKit', () => {
  it('finds the scenes', () => {
    expect(pages.length).toBeGreaterThan(0);
  });

  it.each(pages)('%s promotes no layers', (page) => {
    const css = readFileSync(join(SCENES, page), 'utf8').replaceAll(/\s+/g, '');
    expect(NO_LAYERS.test(css)).toBe(true);
  });
});
