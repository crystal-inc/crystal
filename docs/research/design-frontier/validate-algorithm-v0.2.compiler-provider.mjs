import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

export const TASK6_TYPESCRIPT_VERSION = "5.9.2";
export const TASK6_TYPESCRIPT_JS_SHA256 =
  "e5f1f6b3e82228a89873cc7b941b2465185e839c0692860f83e3e63e53f94c2b";

const task6Require = createRequire(import.meta.url);

export function trustedTask6TypeScriptRoot(candidate) {
  if (typeof candidate !== "string" || candidate.length === 0) return null;
  if (candidate.startsWith("node:")) return null;
  const normalized = candidate.endsWith("/package.json")
    ? dirname(candidate)
    : candidate.endsWith("/lib/typescript.js")
      ? dirname(dirname(candidate))
      : candidate;
  try {
    const packageJson = JSON.parse(
      readFileSync(join(normalized, "package.json"), "utf8"),
    );
    if (
      packageJson.name !== "typescript" ||
      packageJson.version !== TASK6_TYPESCRIPT_VERSION ||
      !["./lib/typescript.js", "lib/typescript.js"].includes(packageJson.main)
    ) return null;
    const compilerSource = readFileSync(join(normalized, "lib", "typescript.js"));
    if (
      createHash("sha256").update(compilerSource).digest("hex") !==
      TASK6_TYPESCRIPT_JS_SHA256
    ) return null;
    return normalized;
  } catch {
    return null;
  }
}

export function loadTask6TypeScriptCompilerProvider(overridePath) {
  const explicitPath = overridePath ?? process.env.TASK6_TYPESCRIPT_5_9_2_PATH;
  let workspacePath;
  if (explicitPath === undefined) {
    try {
      workspacePath = dirname(
        task6Require.resolve("typescript-task6/package.json"),
      );
    } catch {
      workspacePath = undefined;
    }
  }
  const trustedRoot = trustedTask6TypeScriptRoot(explicitPath ?? workspacePath);
  if (!trustedRoot) {
    throw new Error(
      "trusted TypeScript 5.9.2 Compiler API is unavailable; provide TASK6_TYPESCRIPT_5_9_2_PATH",
    );
  }
  const compilerPath = realpathSync(join(trustedRoot, "lib", "typescript.js"));
  const compiler = task6Require(compilerPath);
  if (compiler?.version !== TASK6_TYPESCRIPT_VERSION) {
    throw new Error("trusted TypeScript 5.9.2 Compiler API is unavailable");
  }
  return Object.freeze({
    compiler,
    compilerPath,
    identity: `${compilerPath}\0${TASK6_TYPESCRIPT_VERSION}\0${TASK6_TYPESCRIPT_JS_SHA256}`,
    sha256: TASK6_TYPESCRIPT_JS_SHA256,
    version: TASK6_TYPESCRIPT_VERSION,
  });
}

export function loadTask6TypeScriptCompiler(overridePath) {
  return loadTask6TypeScriptCompilerProvider(overridePath).compiler;
}
