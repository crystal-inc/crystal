// Fails when a package patched in pnpm-workspace.yaml resolves to a version
// its patch is not keyed to. `allowUnusedPatches` lets an install (and a
// Dependabot bump) go through with such a patch unapplied, warning only: this
// check makes that loud. The fix is to remake the patch for the new version
// (`pnpm patch <name>@<version>`, then `pnpm patch-commit`) or drop it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The entries of a top-level YAML block, as `name@version` keys. */
function blockKeys(text: string, block: string): string[] {
  const lines = text.split('\n');
  const start = lines.indexOf(`${block}:`);
  if (start === -1) return [];
  const keys: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line !== '' && !line.startsWith(' ') && !line.startsWith('#')) break;
    const entry = /^ {2}(['"]?)([^'"\s]+)\1:/.exec(line);
    if (entry) keys.push(entry[2]!);
  }
  return keys;
}

function splitKey(key: string): { name: string; version: string } {
  const at = key.lastIndexOf('@');
  return at > 0
    ? { name: key.slice(0, at), version: key.slice(at + 1) }
    : { name: key, version: '' };
}

/** One message per patch that is unused or keyed to a version not installed. */
export function findStalePatches(
  workspaceYaml: string,
  lockfile: string,
): string[] {
  // The lockfile's last document is the project's (the first holds pnpm itself).
  const documents = lockfile.split(/^---$/m);
  const resolved = blockKeys(documents.at(-1)!, 'packages').map(splitKey);
  return blockKeys(workspaceYaml, 'patchedDependencies').flatMap((key) => {
    const { name, version } = splitKey(key);
    const versions = resolved
      .filter((pkg) => pkg.name === name)
      .map((pkg) => pkg.version);
    const others = versions.filter((v) => v !== version);
    if (versions.length === 0) return [`${key}: ${name} is not installed`];
    if (others.length === 0) return [];
    return [
      `${key}: ${name} resolves to ${others.join(', ')}, which the patch does not cover`,
    ];
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = resolve(fileURLToPath(import.meta.url), '../..');
  const stale = findStalePatches(
    readFileSync(resolve(root, 'pnpm-workspace.yaml'), 'utf8'),
    readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8'),
  );
  if (stale.length > 0) {
    console.error(
      [
        'Patches in pnpm-workspace.yaml do not match the installed versions:',
        ...stale.map((message) => `  ${message}`),
        'Remake each patch for the new version (pnpm patch <name>@<version>, then pnpm patch-commit), or drop it if upstream fixed the issue.',
      ].join('\n'),
    );
    process.exit(1);
  }
  console.log('Patched dependencies match their patches.');
}
