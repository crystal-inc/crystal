import { existsSync } from 'node:fs';
import { join } from 'node:path';

const SERVER = 'apps/server';
const hasServer = existsSync(join(import.meta.dirname, SERVER, 'package.json'));

export const hooks = {
  updateConfig(config) {
    // Refuse a version that lost the provenance its earlier releases had; releases older than
    // 30 days are exempt. Set here rather than in pnpm-workspace.yaml: there Dependabot would
    // re-check every lockfile entry against its 7-day cooldown and time out.
    config.trustPolicy = 'no-downgrade';
    config.trustPolicyIgnoreAfter = 43200;

    // Without the private server, rewriting pnpm-lock.yaml would drop the server's entries.
    if (!hasServer) config.frozenLockfile = true;
    return config;
  },

  // `pnpm update`, `pnpm dedupe` and `--no-frozen-lockfile` rewrite the lockfile regardless.
  afterAllResolved(lockfile) {
    if (!hasServer && !lockfile.importers?.[SERVER]) {
      throw new Error(
        `This would drop ${SERVER} from pnpm-lock.yaml. Change dependencies with \`pnpm add\`.`,
      );
    }
    requireCatalogReferences(lockfile);
    return lockfile;
  },
};

/**
 * A dependency a catalog lists is written as `catalog:` in every package, so no package drifts
 * to its own version. The private server keeps its own literals. pnpm runs this hook in its own
 * process, so the catalogs come from the lockfile, which lists only the entries in use.
 */
function requireCatalogReferences(lockfile) {
  const cataloged = new Set(
    Object.values(lockfile.catalogs ?? {}).flatMap(Object.keys),
  );
  const drifted = dependencies(lockfile).filter(
    ({ path, name, specifier }) =>
      path !== SERVER &&
      cataloged.has(name) &&
      !specifier.startsWith('catalog:'),
  );
  if (drifted.length === 0) return;
  throw new Error(
    drifted
      .map(
        ({ path, name, specifier }) =>
          `${path}: ${name} is in a pnpm catalog, so write it as "catalog:", not "${specifier}".`,
      )
      .join('\n'),
  );
}

function dependencies(lockfile) {
  return Object.entries(lockfile.importers ?? {}).flatMap(([path, importer]) =>
    [
      importer.dependencies,
      importer.devDependencies,
      importer.optionalDependencies,
    ].flatMap((group) =>
      Object.entries(group ?? {}).map(([name, { specifier }]) => ({
        path,
        name,
        specifier,
      })),
    ),
  );
}
