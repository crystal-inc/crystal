import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

describe('live draft E2E build boundary', () => {
  it('keeps the production-shaped E2E build on the live draft path', () => {
    const layout = source(
      '../../../src/features/editor/templates/primary/Layout.tsx',
    );
    const chat = source(
      '../../../src/features/editor/ai-chat/AiChatSpace.tsx',
    );
    const environment = source('../../../src/env.ts');
    const buildGate =
      /import\.meta\.env\.DEV\s*\|\|\s*import\.meta\.env\.VITE_E2E\s*===\s*['"]true['"]/;

    expect(environment).toMatch(buildGate);
    expect(layout).toContain('LIVE_DRAFT_BUILD ? liveDraft : undefined');
    expect(chat).toContain('LIVE_DRAFT_BUILD && draft');
  });
});
