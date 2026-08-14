import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const readScripts = (packagePath: string): Record<string, string> => {
  const packageJson = JSON.parse(
    readFileSync(resolve(repoRoot, packagePath), "utf8"),
  ) as { scripts?: Record<string, string> };

  return packageJson.scripts ?? {};
};

test("root package exposes only the supported E2E responsibilities", () => {
  const scripts = readScripts("package.json");
  const e2eScripts = Object.fromEntries(
    Object.entries(scripts).filter(([name]) => name.startsWith("e2e:")),
  );

  assert.deepEqual(e2eScripts, {
    "e2e:check": "pnpm --filter=e2e check",
    "e2e:build:web":
      "pnpm --filter @repo/render-core build:font-oracle && pnpm --filter=web build:e2e",
    "e2e:build:macos":
      "pnpm --filter @repo/render-core build:font-oracle && pnpm --filter=native build:e2e && cd apps/native/src-tauri && cargo tauri build --debug --features e2e-runtime --config tauri.e2e.conf.json",
    "e2e:web": "pnpm --filter=e2e e2e:web",
    "e2e:web:suite": "pnpm --filter=e2e e2e:web:suite",
    "e2e:macos": "pnpm --filter=e2e e2e:macos",
    "e2e:macos:suite": "pnpm --filter=e2e e2e:macos:suite",
  });
});

test("E2E package owns the public CLI and low-level target runners", () => {
  assert.deepEqual(readScripts("e2e/package.json"), {
    check: "pnpm check-types && pnpm test:unit",
    "check-types": "tsc --noEmit",
    "test:unit": 'tsx --test "__tests__/**/*.test.ts"',
    "e2e:web": "tsx cli/main.ts web",
    "e2e:web:suite": "tsx cli/main.ts web --suite",
    "e2e:macos": "tsx cli/main.ts macos",
    "e2e:macos:suite": "tsx cli/main.ts macos --suite",
    "run:web": "wdio run config/targets/web.ts",
    "run:macos:embedded": "wdio run config/targets/macosEmbedded.ts",
    "run:macos:mac2": "wdio run config/targets/macos.ts",
  });
});

test("native builds are invalidated when the embedded frontend changes", () => {
  const buildScript = readFileSync(
    resolve(repoRoot, "apps/native/src-tauri/build.rs"),
    "utf8",
  );

  assert.match(buildScript, /manifest_dir\(\)\.join\("\.\.\/dist"\)/);
  assert.match(buildScript, /cargo:rerun-if-changed=/);
});
