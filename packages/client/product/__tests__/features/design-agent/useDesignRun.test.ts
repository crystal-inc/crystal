import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('useDesignRun', () => {
  it('is a subscription-only React binding and never owns session disposal', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/features/design-agent/ui/useDesignRun.ts'),
      'utf8',
    );

    expect(source).toContain('useSyncExternalStore');
    expect(source).not.toMatch(/\buseEffect\b/);
    expect(source).not.toContain('useMountEffect');
    expect(source).not.toContain('disposeApplication');
    expect(source).not.toContain('disposeView');
    expect(source).not.toContain('AbortController');
  });
});
