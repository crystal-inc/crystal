import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const featureRoot = join(process.cwd(), 'src/features/design-agent');

function sourceFiles(path: string): string[] {
  return readdirSync(path).flatMap((entry) => {
    const absolute = join(path, entry);
    return statSync(absolute).isDirectory()
      ? sourceFiles(absolute)
      : /\.(?:ts|tsx)$/.test(entry)
        ? [absolute]
        : [];
  });
}

describe('design-agent transport architecture', () => {
  it('uses only the root shared contract and the one existing RPC client', () => {
    const sources = sourceFiles(featureRoot).map((path) => ({
      path,
      source: readFileSync(path, 'utf8'),
    }));
    const combined = sources.map(({ source }) => source).join('\n');

    expect(combined).not.toMatch(/from ['"]zod['"]/);
    expect(combined).not.toMatch(/@repo\/api-contracts\//);
    expect(combined).not.toContain('createORPCClient');
    expect(combined).not.toContain('rpcLink');
    expect(combined).not.toContain('frontierDraft');
    expect(combined).not.toMatch(/new\s+WebSocket\s*\(/);
    expect(combined).toContain("from '@repo/api-contracts'");
    expect(combined).toContain("from '@/shared/api/client'");
  });
});
