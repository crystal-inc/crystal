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
    "e2e:build:web": "pnpm --filter=web build:e2e",
    "e2e:build:macos":
      "pnpm --filter=native build:e2e && cd apps/native/src-tauri && cargo tauri build --debug --features e2e-native-pointer --config tauri.e2e.conf.json",
    "e2e:web": "tsx e2e/cli/main.ts web",
    "e2e:macos": "tsx e2e/cli/main.ts macos",
  });
});

test("E2E package exposes only checks and low-level target runners", () => {
  assert.deepEqual(readScripts("e2e/package.json"), {
    check: "pnpm check-types && pnpm test:unit",
    "check-types": "tsc --noEmit",
    "test:unit": 'tsx --test "__tests__/**/*.test.ts"',
    "run:web": "wdio run config/targets/web.ts",
    "run:macos:embedded": "wdio run config/targets/macosEmbedded.ts",
    "run:macos:mac2": "wdio run config/targets/macos.ts",
  });
});
