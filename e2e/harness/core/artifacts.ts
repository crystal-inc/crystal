import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { browser } from "@wdio/globals";
import type { Frameworks } from "@wdio/types";

import { clearActionTrace, readActionTrace } from "./actionTrace.js";
import type { E2ETarget } from "./target.js";

const MIRROR_EXCERPT_LENGTH = 12_000;
const REDACTED = "[REDACTED]";
const e2eRoot = fileURLToPath(new URL("../..", import.meta.url));
const defaultArtifactsRoot = resolve(e2eRoot, "artifacts");
const attemptArtifactErrors: string[] = [];

export function clearArtifactErrors(): void {
  attemptArtifactErrors.length = 0;
}

export function recordArtifactError(artifact: string, error: unknown): void {
  attemptArtifactErrors.push(`${artifact}: ${artifactError(error)}`);
}

export function readArtifactErrors(): readonly string[] {
  return Object.freeze([...attemptArtifactErrors]);
}

interface WindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface ArtifactDriver {
  readonly capabilities: WebdriverIO.Capabilities;
  takeScreenshot(): Promise<string>;
  getPageSource(): Promise<string>;
  getWindowRect(): Promise<WindowRect>;
  readWebDpr?(): Promise<unknown>;
}

interface FailureArtifactOptions {
  readonly artifactsRoot?: string;
  readonly webdriverLogPath?: string;
  readonly now?: () => Date;
  readonly driver?: ArtifactDriver;
}

interface ArtifactTest {
  readonly file: string;
  fullTitle(): string;
}

interface FailureArtifactHooks {
  beforeTest(test: unknown, context: unknown): void;
  afterTest(
    test: unknown,
    context: { readonly test: ArtifactTest },
    result: Frameworks.TestResult,
  ): Promise<void>;
}

export interface FailureArtifactIdentity {
  readonly specFile: string;
  readonly fullTitle: string;
}

function artifactIdentity(context: {
  readonly test: ArtifactTest;
}): FailureArtifactIdentity {
  const absoluteSpecFile = resolve(context.test.file);
  const specFile = relative(e2eRoot, absoluteSpecFile);
  if (
    specFile === ".." ||
    specFile.startsWith(`..${sep}`) ||
    isAbsolute(specFile)
  ) {
    throw new Error(`E2E spec file must be inside ${e2eRoot}`);
  }
  return Object.freeze({
    specFile: specFile.split(sep).join("/"),
    fullTitle: context.test.fullTitle(),
  });
}

function artifactIdentityComponent(identity: FailureArtifactIdentity): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([identity.specFile, identity.fullTitle]))
    .digest("hex")
    .slice(0, 16);
  const safe = identity.fullTitle
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = (safe || "unnamed-test").slice(0, 79).replace(/-+$/g, "");
  return `${slug || "unnamed-test"}-${digest}`;
}

function failureArtifactDirAtRoot(
  artifactsRoot: string,
  target: Readonly<E2ETarget>,
  identity: FailureArtifactIdentity,
  attempt: number,
): string {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error(
      `Failure artifact attempt must be a positive integer; received ${attempt}`,
    );
  }
  return resolve(
    artifactsRoot,
    target.id,
    artifactIdentityComponent(identity),
    `attempt-${attempt}`,
  );
}

export function failureArtifactDir(
  target: Readonly<E2ETarget>,
  identity: FailureArtifactIdentity,
  attempt: number,
): string {
  return failureArtifactDirAtRoot(
    defaultArtifactsRoot,
    target,
    identity,
    attempt,
  );
}

function globalArtifactDriver(): ArtifactDriver {
  return {
    capabilities: browser.capabilities,
    takeScreenshot: () => browser.takeScreenshot(),
    getPageSource: () => browser.getPageSource(),
    getWindowRect: () => browser.getWindowRect(),
    readWebDpr: () => browser.execute(() => window.devicePixelRatio),
  };
}

function artifactError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : `UnknownError: ${String(error)}`;
}

function mirrorExcerpt(source: string, target: Readonly<E2ETarget>): string {
  if (source.length <= MIRROR_EXCERPT_LENGTH) return source;
  const rootMarkers =
    target.os === "web"
      ? ['aria-label="Canvas"', "aria-label='Canvas'"]
      : ['label="Canvas"', "label='Canvas'", 'name="Canvas"', "name='Canvas'"];
  const marker =
    [...rootMarkers, "Canvas renderer:"]
      .map((candidate) => source.indexOf(candidate))
      .find((index) => index >= 0) ?? -1;
  const desiredStart = marker < 0 ? 0 : marker - MIRROR_EXCERPT_LENGTH / 2;
  const start = Math.max(
    0,
    Math.min(desiredStart, source.length - MIRROR_EXCERPT_LENGTH),
  );
  return source.slice(start, start + MIRROR_EXCERPT_LENGTH);
}

function isSensitiveCapabilityKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z]/g, "");
  return (
    [
      "accesskey",
      "apikey",
      "privatekey",
      "token",
      "password",
      "secret",
      "username",
      "credential",
      "authorization",
    ].some((sensitive) => normalized.includes(sensitive)) ||
    normalized === "key" ||
    normalized === "user"
  );
}

function redactUrlCredentials(value: string): string {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.username !== "") url.username = REDACTED;
  if (url.password !== "") url.password = REDACTED;
  for (const key of [...url.searchParams.keys()]) {
    if (isSensitiveCapabilityKey(key)) url.searchParams.set(key, REDACTED);
  }
  return url.toString();
}

function redactCapabilities(
  value: unknown,
  seen = new WeakSet<object>(),
): unknown {
  if (typeof value === "string") return redactUrlCredentials(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactCapabilities(item, seen));
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      isSensitiveCapabilityKey(key)
        ? REDACTED
        : redactCapabilities(child, seen),
    ]),
  );
}

function capabilityDpr(
  capabilities: WebdriverIO.Capabilities,
): number | undefined {
  for (const key of [
    "devicePixelRatio",
    "pixelRatio",
    "appium:devicePixelRatio",
    "appium:pixelRatio",
  ]) {
    const value = Reflect.get(capabilities, key);
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return value;
    }
  }
  return undefined;
}

async function assertWorkerLogPath(
  workerLogPath: string,
  targetArtifactRoot: string,
): Promise<string> {
  const [canonicalRoot, canonicalPath] = await Promise.all([
    realpath(targetArtifactRoot),
    realpath(resolve(workerLogPath)),
  ]);
  const relativePath = relative(canonicalRoot, canonicalPath);
  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error(
      `WDIO_LOG_PATH must point inside ${targetArtifactRoot}; received ${canonicalPath}`,
    );
  }
  return canonicalPath;
}

async function collectFailureArtifacts(
  target: Readonly<E2ETarget>,
  identity: FailureArtifactIdentity,
  attempt: number,
  options: FailureArtifactOptions,
): Promise<void> {
  const trace = readActionTrace();
  const artifactsRoot = resolve(options.artifactsRoot ?? defaultArtifactsRoot);
  const directory = failureArtifactDirAtRoot(
    artifactsRoot,
    target,
    identity,
    attempt,
  );
  const errors = [...readArtifactErrors()];

  try {
    await mkdir(directory, { recursive: true });
  } catch {
    return;
  }

  const noteError = (artifact: string, error: unknown): void => {
    errors.push(`${artifact}: ${artifactError(error)}`);
  };
  const write = async (
    artifact: string,
    contents: string | Uint8Array,
  ): Promise<void> => {
    try {
      await writeFile(resolve(directory, artifact), contents);
    } catch (error: unknown) {
      noteError(artifact, error);
    }
  };

  const driver = options.driver ?? globalArtifactDriver();

  try {
    const screenshot = await driver.takeScreenshot();
    await write("window.png", Buffer.from(screenshot, "base64"));
  } catch (error: unknown) {
    noteError("window.png", error);
  }

  let source: string;
  try {
    source = await driver.getPageSource();
  } catch (error: unknown) {
    noteError("ax-source.xml-or-html", error);
    source = `AX source unavailable: ${artifactError(error)}`;
  }
  await write("ax-source.xml-or-html", source);
  await write("mirror-excerpt.xml-or-html", mirrorExcerpt(source, target));
  await write("pointer-actions.json", `${JSON.stringify(trace, null, 2)}\n`);

  let windowRect: WindowRect | null = null;
  try {
    windowRect = await driver.getWindowRect();
  } catch (error: unknown) {
    noteError("environment.json", error);
  }

  let dpr = capabilityDpr(driver.capabilities);
  if (
    dpr === undefined &&
    target.os === "web" &&
    driver.readWebDpr !== undefined
  ) {
    try {
      const reported = await driver.readWebDpr();
      if (
        typeof reported === "number" &&
        Number.isFinite(reported) &&
        reported > 0
      ) {
        dpr = reported;
      }
    } catch (error: unknown) {
      noteError("environment.json", error);
    }
  }

  const environment = {
    targetId: target.id,
    expectedRenderer: target.renderer,
    capabilities: redactCapabilities(driver.capabilities),
    windowRect,
    ...(dpr === undefined ? {} : { dpr }),
    timestamp: (options.now ?? (() => new Date()))().toISOString(),
  };
  await write("environment.json", `${JSON.stringify(environment, null, 2)}\n`);

  try {
    const targetArtifactRoot = resolve(artifactsRoot, target.id);
    const configuredLogPath =
      options.webdriverLogPath ?? process.env.WDIO_LOG_PATH;
    if (configuredLogPath === undefined) {
      throw new Error("WDIO_LOG_PATH is unavailable in this worker");
    }
    const workerLogPath = await assertWorkerLogPath(
      configuredLogPath,
      targetArtifactRoot,
    );
    await write("webdriver.log", await readFile(workerLogPath));
  } catch (error: unknown) {
    noteError("webdriver.log", error);
    await write(
      "webdriver.log",
      `WebDriver log unavailable: ${artifactError(error)}\n`,
    );
  }

  if (errors.length > 0) {
    try {
      await appendFile(
        resolve(directory, "artifact-errors.txt"),
        `${errors.join("\n")}\n`,
      );
    } catch {
      // Artifact collection must never replace the original test failure.
    }
  }
}

async function recordUnexpectedCollectionError(
  target: Readonly<E2ETarget>,
  identity: FailureArtifactIdentity,
  attempt: number,
  options: FailureArtifactOptions,
  error: unknown,
): Promise<void> {
  try {
    const directory = failureArtifactDirAtRoot(
      resolve(options.artifactsRoot ?? defaultArtifactsRoot),
      target,
      identity,
      attempt,
    );
    await mkdir(directory, { recursive: true });
    await appendFile(
      resolve(directory, "artifact-errors.txt"),
      `artifact collection: ${artifactError(error)}\n`,
    );
  } catch {
    // The original test failure remains the only error reported by WDIO.
  }
}

export function createFailureArtifactHooks(
  target: Readonly<E2ETarget>,
  options: FailureArtifactOptions = {},
): FailureArtifactHooks {
  return {
    beforeTest(): void {
      clearActionTrace();
      clearArtifactErrors();
    },
    async afterTest(_test, context, result): Promise<void> {
      if (result.passed) return;
      const attempt = result.retries.attempts + 1;
      let identity: FailureArtifactIdentity;
      try {
        identity = artifactIdentity(context);
      } catch {
        return;
      }
      try {
        await collectFailureArtifacts(target, identity, attempt, options);
      } catch (error: unknown) {
        await recordUnexpectedCollectionError(
          target,
          identity,
          attempt,
          options,
          error,
        );
      }
    },
  };
}
