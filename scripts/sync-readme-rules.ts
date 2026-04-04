/**
 * Generates .oneagent/rules/ from workspace package READMEs.
 * Auto-discovers all packages via pnpm-workspace.yaml globs,
 * wraps each README with frontmatter (description + globs) so
 * AI agents only load docs relevant to the files being edited.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { globSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const rulesDir = join(root, ".oneagent", "rules");

const workspaceConfig = readFileSync(
  join(root, "pnpm-workspace.yaml"),
  "utf-8",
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

for (const dir of packageDirs) {
  const readmePath = join(dir, "README.md");
  if (!existsSync(readmePath)) continue;

  const content = readFileSync(readmePath, "utf-8");
  const relDir = relative(root, dir);

  // Prefer package.json "name" (e.g. "@repo/engine") over folder name
  const pkgJsonPath = join(dir, "package.json");
  let pkgName = basename(dir);
  if (existsSync(pkgJsonPath)) {
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf-8"));
    pkgName = pkgJson.name ?? pkgName;
  }

  // e.g. "packages/engine" → "packages-engine-architecture.md"
  const ruleName = `${relDir.replaceAll("/", "-")}-architecture`;

  const rule = `---
name: "${pkgName} architecture"
description: "Architecture and API docs for ${pkgName}"
globs: "${relDir}/**"
applyTo: "${relDir}/**"
---

${content}`;

  writeFileSync(join(rulesDir, `${ruleName}.md`), rule);
  console.log(`  ${ruleName}.md  ←  ${relDir}/README.md`);
  count++;
}

console.log(`\nSynced ${count} README(s) to .oneagent/rules/`);
