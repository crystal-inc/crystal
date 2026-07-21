import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(process.cwd(), 'scripts/assert-production-dev-ai-boundary.mjs'),
  'utf8',
);

describe('production bundle targets', () => {
  it('builds the shared native frontend once without operating-system modes', () => {
    expect(source).toContain("{ name: 'native', root: 'apps/native' }");
    expect(source).not.toContain('tauri-macos');
    expect(source).not.toContain('tauri-ios');
    expect(source).not.toContain("'--mode'");
  });
});
