import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeFigma } from '@crystal/universal-plugin/testing/figma';

/**
 * `./testing/figma` is a published subpath that ships a FAKE host.
 *
 * That makes it the one subpath where "can production reach this?" is a question
 * worth a guard rather than a comment. A backend that quietly imported the fake
 * would pass every test in this package and do nothing in a real document — the
 * same class of hole the figma adapter's own isolation test exists to close.
 */
const SOURCE = fileURLToPath(new URL('../../src', import.meta.url));

/** Every `.ts` under `src/`, except the testing entry point itself. */
function productionSources(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return entry === 'testing' ? [] : productionSources(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

describe('testing-fake isolation', () => {
  it('no production module imports the figma fake', () => {
    const reaching = productionSources(SOURCE).filter((path) =>
      /from\s+['"][^'"]*testing\/fakeFigma['"]|@crystal\/universal-plugin\/testing/.test(readFileSync(path, 'utf8')),
    );
    expect(reaching).toEqual([]);
  });

  it('the ./testing/figma subpath resolves and hands back a usable host', () => {
    const fake = createFakeFigma();
    expect(typeof fake.figma.createRectangle).toBe('function');
    expect(fake.page.type).toBe('PAGE');
  });

  it('refuses an event it does not model, rather than subscribing to nothing', () => {
    const fake = createFakeFigma();
    expect(() => fake.figma.on('selectionchange', () => undefined)).toThrow(/does not model/);
  });
});
