import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CANONICAL_IDENTIFIER_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/u;

interface CanonicalNativeBundleIdentifierDeps {
  readonly readFile?: (path: string) => string;
}

export function assertCanonicalNativeBundleIdentifier(
  identifier: unknown,
): asserts identifier is string {
  if (
    typeof identifier !== 'string' ||
    !CANONICAL_IDENTIFIER_PATTERN.test(identifier)
  ) {
    throw new Error(
      'Native Tauri config requires a valid canonical bundle identifier',
    );
  }
}

export function canonicalNativeBundleIdentifier(
  workspaceRoot: string,
  deps: Readonly<CanonicalNativeBundleIdentifierDeps> = {},
): string {
  const configPath = join(
    resolve(workspaceRoot),
    'apps',
    'native',
    'src-tauri',
    'tauri.conf.json',
  );
  const config = JSON.parse(
    (deps.readFile ?? ((path) => readFileSync(path, 'utf8')))(configPath),
  ) as { readonly identifier?: unknown };
  assertCanonicalNativeBundleIdentifier(config.identifier);
  return config.identifier;
}
