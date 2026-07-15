import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import type { Options } from "@wdio/types";
import type { VisualServiceOptions } from "@wdio/visual-service";

import type { E2ETarget } from "../harness/core/target.js";
import { currentTarget } from "../harness/core/target.js";

export const e2eRoot = fileURLToPath(new URL("..", import.meta.url));
export const repoRoot = resolve(e2eRoot, "..");

export function artifactPath(...segments: string[]): string {
  return resolve(e2eRoot, "artifacts", currentTarget().id, ...segments);
}

export function createWdioConfig(
  target: Readonly<E2ETarget>,
): Options.Testrunner {
  const visualServiceOptions = {
    baselineFolder: resolve(e2eRoot, "baselines", target.baselineKey),
    formatImageName: "{tag}",
    autoSaveBaseline: false,
  } satisfies VisualServiceOptions;

  return {
    runner: "local",
    framework: "mocha",
    maxInstances: 1,
    specs: [resolve(e2eRoot, "tests/editor/**/*.e2e.ts")],
    waitforTimeout: 10_000,
    reporters: ["spec"],
    outputDir: resolve(e2eRoot, "artifacts", target.id),
    services: [["visual", visualServiceOptions]],
  };
}
