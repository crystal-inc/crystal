import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildHtmlRuntimeModule } from '../../scripts/buildHtmlRuntime';

describe('generated HTML runtime', () => {
  it('keeps the committed runtime in step with its sources', async () => {
    expect(await buildHtmlRuntimeModule()).toBe(
      await readFile(
        new URL('../../src/html-export/runtime.generated.ts', import.meta.url),
        'utf8',
      ),
    );
  }, 60_000);
});
