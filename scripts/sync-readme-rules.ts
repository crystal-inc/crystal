/**
 * Generates .oneagent/rules/ from workspace package READMEs.
 * Auto-discovers all packages via pnpm-workspace.yaml globs,
 * wraps each README with frontmatter so AI agents only load docs relevant to
 * the files being edited: `globs` (Cursor), `applyTo` (Copilot) and `paths`
 * (Claude Code, which reads no other field and loads a rule without `paths`
 * at the start of every session).
 *
 * Packages that live in a PRIVATE submodule are skipped — see `isPrivate`.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { globSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rulesDir = join(root, '.oneagent', 'rules');

/**
 * Private-submodule exclusion.
 *
 * `apps/server` is a tracked SYMLINK into a private submodule under `.private/`.
 * Reading its README through the symlink and writing a rule
 * file would republish a private design into this public repo — and `sync:rules`
 * runs automatically from `.githooks/post-checkout` and `_lib.sh`, so nobody
 * would ever decide to publish it.
 *
 * The submodule list is DERIVED from scripts/links.manifest.sh (the single
 * source of truth for which paths are private), so a third submodule is covered
 * by its data line alone — nothing here names a package.
 */
const manifestPath = join(root, 'scripts', 'links.manifest.sh');
const submoduleBlock = existsSync(manifestPath)
  ? (readFileSync(manifestPath, 'utf-8').match(
      /SUBMODULES=\(([\s\S]*?)\)/,
    )?.[1] ?? '')
  : '';
const submoduleDirs = [...submoduleBlock.matchAll(/"([^"]+)"/g)].map((m) =>
  realpath(resolve(root, m[1])),
);

function realpath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** True when `dir` resolves into one of the private submodules. */
function isPrivate(dir: string): boolean {
  const real = realpath(dir);
  return submoduleDirs.some(
    (sub) => real === sub || real.startsWith(sub + sep),
  );
}

const workspaceConfig = readFileSync(
  join(root, 'pnpm-workspace.yaml'),
  'utf-8',
);

// Extracts glob patterns like "apps/*" and "packages/*" from YAML list
const workspaceGlobs = [...workspaceConfig.matchAll(/- ["'](.+)["']/g)].map(
  (m) => m[1],
);

// Expands globs to actual directories on disk
const packageDirs = workspaceGlobs.flatMap((pattern) =>
  globSync(pattern, { cwd: root }).map((p) => join(root, p)),
);

mkdirSync(rulesDir, { recursive: true });

let count = 0;
let skipped = 0;

for (const dir of packageDirs) {
  const readmePath = join(dir, 'README.md');
  const relDir = relative(root, dir);

  // e.g. "packages/engine" → "packages-engine-architecture.md"
  const ruleName = `${relDir.replaceAll('/', '-')}-architecture`;

  if (isPrivate(dir)) {
    // Self-healing: remove any rule a previous (pre-exclusion) run published,
    // so `pnpm sync:rules` alone is enough to clear a leak from the tree.
    const stale = join(rulesDir, `${ruleName}.md`);
    if (existsSync(stale)) {
      rmSync(stale);
      console.log(`  removed ${ruleName}.md  (private submodule)`);
    }
    console.log(
      `  skipped ${relDir}  (private submodule — not published here)`,
    );
    skipped++;
    continue;
  }

  if (!existsSync(readmePath)) continue;

  const content = readFileSync(readmePath, 'utf-8');

  // Prefer package.json "name" (e.g. "@repo/engine") over folder name
  const pkgJsonPath = join(dir, 'package.json');
  let pkgName = basename(dir);
  if (existsSync(pkgJsonPath)) {
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'));
    pkgName = pkgJson.name ?? pkgName;
  }

  const rule = `---
name: "${pkgName} architecture"
description: "Architecture and API docs for ${pkgName}"
globs: "${relDir}/**"
applyTo: "${relDir}/**"
paths:
  - "${relDir}/**"
---

${content}`;

  writeFileSync(join(rulesDir, `${ruleName}.md`), rule);
  console.log(`  ${ruleName}.md  ←  ${relDir}/README.md`);
  count++;
}

console.log(
  `\nSynced ${count} README(s) to .oneagent/rules/` +
    (skipped > 0 ? ` (${skipped} private submodule package(s) skipped)` : ''),
);
