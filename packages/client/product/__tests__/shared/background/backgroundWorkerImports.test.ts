import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(__dirname, '../../../src');

/**
 * The worker runs pure data transforms. Its import graph must not reach the
 * runner that starts it (a worker bundling its own start — `?worker&inline` —
 * recurses), nor UI, stores or the platform.
 */
it('the background worker imports no runner, UI, store or platform module', () => {
  const entry = resolve(root, 'shared/background/backgroundTask.worker.ts');
  const forbiddenFiles =
    /shared\/background\/(runBackgroundTask|startBackgroundWorker)|\/stores\/|\/ui\/|\.tsx$/;
  const forbiddenPackages =
    /^(react|react-dom|zustand|@tauri-apps\/.*)$|^@\/platform/;
  const seen = new Set<string>();
  const offending: string[] = [];
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    if (forbiddenFiles.test(file)) offending.push(file.slice(root.length));
    for (const specifier of valueImports(readFileSync(file, 'utf8'))) {
      if (forbiddenPackages.test(specifier))
        offending.push(`${file.slice(root.length)} → ${specifier}`);
      else if (specifier.startsWith('.'))
        visit(resolveSource(resolve(dirname(file), specifier)));
      else if (specifier.startsWith('@/'))
        visit(resolveSource(resolve(root, specifier.slice(2))));
    }
  };
  visit(entry);
  expect(seen.size).toBeGreaterThan(5);
  expect(offending).toEqual([]);
});

/** Specifiers a module imports at runtime: type-only imports are erased. */
function valueImports(source: string): string[] {
  const specifiers: string[] = [];
  const pattern =
    /(?:^|\n)\s*(import|export)\s+(type\s+)?([\s\S]*?)\s*from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) {
    if (match[5] || match[6]) {
      specifiers.push((match[5] ?? match[6])!);
      continue;
    }
    if (match[2]) continue;
    const clause = match[3]!;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (
      braces &&
      braces[1]!
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .every((part) => part.startsWith('type '))
    )
      continue;
    specifiers.push(match[4]!.split('?')[0]!);
  }
  return specifiers;
}

function resolveSource(base: string): string {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      // try the next extension
    }
  }
  throw new Error(`Cannot resolve ${base}`);
}
