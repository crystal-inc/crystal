import { readdirSync, realpathSync, type Dirent } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo-absolute path to the e2e package root (…/testing/e2e). */
const e2eRoot = fileURLToPath(new URL('..', import.meta.url));

/** Absolute path to the e2e `specs` directory. */
export const E2E_SPECS_DIR = resolve(e2eRoot, 'specs');

function relativePathWithin(root: string, path: string): string {
  const relativePath = relative(root, path);
  if (
    isAbsolute(relativePath) ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`)
  ) {
    throw new Error(
      `Spec path ${JSON.stringify(path)} is outside the E2E specs directory`,
    );
  }
  return relativePath;
}

function isDisappearedPathError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  return error.code === 'ENOENT' || error.code === 'ENOTDIR';
}

/**
 * Discover concrete spec candidates beneath the registry-owned specs tree.
 * Filesystem discovery supplies candidates; suite and eligibility registries
 * decide which of those candidates belong to a requested run.
 */
export function discoverSpecs(
  specsRoot: string = E2E_SPECS_DIR,
): readonly string[] {
  const absoluteRoot = resolve(specsRoot);
  relativePathWithin(E2E_SPECS_DIR, absoluteRoot);

  const realSpecsRoot = realpathSync(E2E_SPECS_DIR);
  const realRoot = realpathSync(absoluteRoot);
  relativePathWithin(realSpecsRoot, realRoot);

  const specs: string[] = [];
  const visitDirectory = (directory: string, mustExist: boolean): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(directory, {
        encoding: 'utf8',
        withFileTypes: true,
      });
    } catch (error) {
      if (!mustExist && isDisappearedPathError(error)) return;
      throw error;
    }

    for (const entry of entries) {
      const candidate = resolve(directory, entry.name);
      relativePathWithin(E2E_SPECS_DIR, candidate);
      if (entry.isSymbolicLink()) continue;

      let realCandidate: string;
      try {
        realCandidate = realpathSync(candidate);
      } catch (error) {
        if (isDisappearedPathError(error)) continue;
        throw error;
      }
      const candidateRelative = relativePathWithin(
        realSpecsRoot,
        realCandidate,
      );
      if (entry.isDirectory()) {
        visitDirectory(candidate, false);
      } else if (entry.isFile() && entry.name.endsWith('.e2e.ts')) {
        specs.push(`specs/${candidateRelative.split(sep).join('/')}`);
      }
    }
  };

  visitDirectory(absoluteRoot, true);
  return specs.sort();
}
