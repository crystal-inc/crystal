import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { browser } from "@wdio/globals";
import type { Frameworks } from "@wdio/types";

import type { ExecutionContext } from "../../config/executionProfile.js";
import { clearActionTrace, readActionTrace } from "./actionTrace.js";
import { evidenceAdapterKey, type EvidenceAdapterKey } from "./adapters.js";
import {
  buildFailureArtifactManifest,
  type FailureArtifactFile,
} from "./artifactManifest.js";
import {
  DiagnosticBudget,
  PAGE_SOURCE_MAX_BYTES,
  TEXT_LOG_MAX_BYTES,
} from "./logs.js";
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
  // Web-only supplemental evidence (live content is human-gated).
  getBrowserLogs?(): Promise<unknown>;
  getCurrentUrl?(): Promise<string>;
  // Mac2-only supplemental evidence (live content is human-gated).
  getAppiumLogs?(): Promise<unknown>;
  getAppState?(): Promise<unknown>;
  /**
   * Arm a native screen recording (Appium `startRecordingScreen`). Called in
   * `beforeTest` for opt-in native video so the subsequent `captureScreenRecording`
   * stop returns a recording that actually spans the attempt.
   */
  beginScreenRecording?(): Promise<void>;
  /**
   * Stop the native recording and return it as base64 mp4 (Appium
   * `stopRecordingScreen`); only invoked for opt-in native video on failure.
   */
  captureScreenRecording?(): Promise<string>;
}

interface EvidenceAdapterMetadata {
  readonly rootMarkers: readonly string[];
  readonly readsWebDpr: boolean;
  readonly screenRecordingCommands: boolean;
  readonly capturesFailureVideo: boolean;
}

const NATIVE_ROOT_MARKERS = Object.freeze([
  'label="Canvas"',
  "label='Canvas'",
  'name="Canvas"',
  "name='Canvas'",
]);

const EVIDENCE_ADAPTER_METADATA: Record<
  EvidenceAdapterKey,
  EvidenceAdapterMetadata
> = {
  "web-webdriver": {
    rootMarkers: Object.freeze(['aria-label="Canvas"', "aria-label='Canvas'"]),
    readsWebDpr: true,
    screenRecordingCommands: false,
    capturesFailureVideo: false,
  },
  "macos-appium": {
    rootMarkers: NATIVE_ROOT_MARKERS,
    readsWebDpr: false,
    screenRecordingCommands: true,
    capturesFailureVideo: true,
  },
  "ios-appium": {
    rootMarkers: NATIVE_ROOT_MARKERS,
    readsWebDpr: false,
    screenRecordingCommands: false,
    capturesFailureVideo: false,
  },
  "android-appium": {
    rootMarkers: NATIVE_ROOT_MARKERS,
    readsWebDpr: false,
    screenRecordingCommands: false,
    capturesFailureVideo: false,
  },
};

interface FailureArtifactOptions {
  readonly artifactsRoot?: string;
  readonly webdriverLogPath?: string;
  /** Injectable total cap; production callers use the default diagnostic budget. */
  readonly diagnosticBudgetBytes?: number;
  readonly now?: () => Date;
  readonly driver?: ArtifactDriver;
  /** Opt-in native screen recording for retried/failing macOS tests. */
  readonly captureNativeVideo?: boolean;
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
  execution: ExecutionContext,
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
    execution.profile.key,
    execution.runId,
    artifactIdentityComponent(identity),
    `attempt-${attempt}`,
  );
}

export function failureArtifactDir(
  execution: ExecutionContext,
  identity: FailureArtifactIdentity,
  attempt: number,
): string {
  return failureArtifactDirAtRoot(
    defaultArtifactsRoot,
    execution,
    identity,
    attempt,
  );
}

function globalArtifactDriver(target: Readonly<E2ETarget>): ArtifactDriver {
  const metadata = EVIDENCE_ADAPTER_METADATA[evidenceAdapterKey(target)];
  const base: ArtifactDriver = {
    capabilities: browser.capabilities,
    takeScreenshot: () => browser.takeScreenshot(),
    getPageSource: () => browser.getPageSource(),
    getWindowRect: () => browser.getWindowRect(),
    ...(metadata.readsWebDpr
      ? { readWebDpr: () => browser.execute(() => window.devicePixelRatio) }
      : {}),
  };
  // Screen recording is an Appium (native) command — a web BiDi/Chromedriver
  // session has no `startRecordingScreen`/`stopRecordingScreen`, so the
  // capture members are provided ONLY on native targets. `collectNativeVideo`
  // additionally gates on the opt-in flag, so a plain native run records
  // nothing.
  if (!metadata.screenRecordingCommands) return base;
  return {
    ...base,
    beginScreenRecording: async () => {
      await browser.startRecordingScreen();
    },
    captureScreenRecording: () => browser.stopRecordingScreen(),
  };
}

function artifactError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : `UnknownError: ${String(error)}`;
}

function mirrorExcerpt(source: string, target: Readonly<E2ETarget>): string {
  if (source.length <= MIRROR_EXCERPT_LENGTH) return source;
  const { rootMarkers } = EVIDENCE_ADAPTER_METADATA[evidenceAdapterKey(target)];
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

/**
 * The live renderer label the product exposed, read from the accessibility
 * source we already fetched (`Canvas renderer: WASM|Metal|Loading`). No
 * extra driver round-trip; falls back to `unknown` when the diagnostic is
 * absent from the captured source.
 */
function observedRendererLabel(source: string): string {
  const match = /Canvas renderer:\s*([A-Za-z][A-Za-z0-9 ]*)/.exec(source);
  return match?.[1]?.trim() ?? "unknown";
}

interface ReferencedArtifact {
  readonly kind: string;
  readonly absolutePath: string;
  readonly bytes: number;
}

/**
 * Reference the actual/diff PNGs the owning visual transport already wrote for
 * this target (web `@wdio/visual-service` or the Mac2 local comparator), without
 * copying or re-owning them. Missing folders are skipped. There is no `expected`
 * bucket: `@wdio/visual-service` writes the baseline to `baselineFolder`
 * (`baselines/<key>`), never to `screenshotPath/expected`, so that bucket was
 * always empty on the web path and is not scanned.
 */
async function collectVisualEvidence(
  artifactsRoot: string,
  execution: ExecutionContext,
): Promise<readonly ReferencedArtifact[]> {
  const visualRoot = resolve(
    artifactsRoot,
    execution.profile.key,
    execution.runId,
    "visual",
  );
  const referenced: ReferencedArtifact[] = [];
  for (const bucket of ["actual", "diff"] as const) {
    const bucketDir = resolve(visualRoot, bucket);
    let names: string[];
    try {
      names = await readdir(bucketDir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      if (!name.toLowerCase().endsWith(".png")) continue;
      const absolutePath = resolve(bucketDir, name);
      try {
        const info = await stat(absolutePath);
        if (!info.isFile()) continue;
        referenced.push({
          kind: `visual-${bucket}`,
          absolutePath,
          bytes: info.size,
        });
      } catch {
        // A vanished/unreadable visual file is simply not referenced.
      }
    }
  }
  return referenced;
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
  execution: ExecutionContext,
  identity: FailureArtifactIdentity,
  attempt: number,
  durationMs: number,
  options: FailureArtifactOptions,
): Promise<void> {
  const trace = readActionTrace();
  const artifactsRoot = resolve(options.artifactsRoot ?? defaultArtifactsRoot);
  const directory = failureArtifactDirAtRoot(
    artifactsRoot,
    execution,
    identity,
    attempt,
  );
  const errors = [...readArtifactErrors()];

  try {
    await mkdir(directory, { recursive: true });
  } catch {
    return;
  }

  // Every successfully written or referenced diagnostic is recorded here so the
  // manifest can point at all of them. The budget bounds total per-attempt
  // diagnostics; opt-in video is deliberately routed around it.
  const files: FailureArtifactFile[] = [];
  const budget = new DiagnosticBudget(options.diagnosticBudgetBytes);

  const noteError = (artifact: string, error: unknown): void => {
    errors.push(`${artifact}: ${artifactError(error)}`);
  };
  const recordFile = (kind: string, relativePath: string, bytes: number) => {
    files.push({ kind, relativePath, bytes });
  };
  const writeText = async (
    kind: string,
    filename: string,
    contents: string | Uint8Array,
    perFileCap: number,
  ): Promise<void> => {
    const bounded = budget.fit(contents, perFileCap);
    try {
      await writeFile(resolve(directory, filename), bounded.content);
      recordFile(kind, filename, bounded.content.length);
    } catch (error: unknown) {
      noteError(filename, error);
    }
  };
  const writeBinary = async (
    kind: string,
    filename: string,
    contents: Buffer,
    countAgainstBudget: boolean,
  ): Promise<void> => {
    try {
      await writeFile(resolve(directory, filename), contents);
      recordFile(kind, filename, contents.length);
      if (countAgainstBudget) budget.reserve(contents.length);
    } catch (error: unknown) {
      noteError(filename, error);
    }
  };
  const writeCompleteJson = async (
    kind: string,
    filename: string,
    contents: string,
  ): Promise<void> => {
    const content = Buffer.from(contents, "utf8");
    if (content.length > budget.remaining) {
      noteError(
        filename,
        new Error(
          `Complete JSON requires ${content.length} bytes but the diagnostic budget has ${budget.remaining} bytes remaining`,
        ),
      );
      return;
    }
    try {
      await writeFile(resolve(directory, filename), content);
      recordFile(kind, filename, content.length);
      budget.reserve(content.length);
    } catch (error: unknown) {
      noteError(filename, error);
    }
  };

  const driver = options.driver ?? globalArtifactDriver(target);

  try {
    const screenshot = await driver.takeScreenshot();
    await writeBinary(
      "screenshot",
      "window.png",
      Buffer.from(screenshot, "base64"),
      true,
    );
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
  await writeText(
    "ax-source",
    "ax-source.xml-or-html",
    source,
    PAGE_SOURCE_MAX_BYTES,
  );
  await writeText(
    "mirror-excerpt",
    "mirror-excerpt.xml-or-html",
    mirrorExcerpt(source, target),
    PAGE_SOURCE_MAX_BYTES,
  );
  await writeCompleteJson(
    "input-actions",
    "input-actions.json",
    `${JSON.stringify(trace, null, 2)}\n`,
  );

  let windowRect: WindowRect | null = null;
  try {
    windowRect = await driver.getWindowRect();
  } catch (error: unknown) {
    noteError("environment.json", error);
  }

  let dpr = capabilityDpr(driver.capabilities);
  if (
    dpr === undefined &&
    EVIDENCE_ADAPTER_METADATA[evidenceAdapterKey(target)].readsWebDpr &&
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
    profile: execution.profile,
    runId: execution.runId,
    expectedRenderer: target.renderer,
    capabilities: redactCapabilities(driver.capabilities),
    windowRect,
    ...(dpr === undefined ? {} : { dpr }),
    timestamp: (options.now ?? (() => new Date()))().toISOString(),
  };
  // `JSON.stringify` runs before `writeText` awaits; a non-serializable
  // capability throws here and is caught by the top-level owner, never masking
  // the original product failure.
  const environmentJson = `${JSON.stringify(environment, null, 2)}\n`;
  await writeCompleteJson("environment", "environment.json", environmentJson);

  try {
    const targetArtifactRoot = resolve(
      artifactsRoot,
      execution.profile.key,
      execution.runId,
    );
    const configuredLogPath =
      options.webdriverLogPath ?? process.env.WDIO_LOG_PATH;
    if (configuredLogPath === undefined) {
      throw new Error("WDIO_LOG_PATH is unavailable in this worker");
    }
    const workerLogPath = await assertWorkerLogPath(
      configuredLogPath,
      targetArtifactRoot,
    );
    await writeText(
      "webdriver-log",
      "webdriver.log",
      await readFile(workerLogPath),
      TEXT_LOG_MAX_BYTES,
    );
  } catch (error: unknown) {
    noteError("webdriver.log", error);
    await writeText(
      "webdriver-log",
      "webdriver.log",
      `WebDriver log unavailable: ${artifactError(error)}\n`,
      TEXT_LOG_MAX_BYTES,
    );
  }

  await collectTargetEvidence(target, driver, writeText, noteError);
  await collectNativeVideo(target, driver, options, writeBinary, noteError);
  await referenceVisualEvidence(
    artifactsRoot,
    execution,
    directory,
    recordFile,
    budget,
  );

  // Flush accumulated errors before the manifest so it references them too.
  if (errors.length > 0) {
    try {
      const errorsBuffer = Buffer.from(`${errors.join("\n")}\n`, "utf8");
      await writeFile(resolve(directory, "artifact-errors.txt"), errorsBuffer);
      recordFile("artifact-errors", "artifact-errors.txt", errorsBuffer.length);
    } catch {
      // Artifact collection must never replace the original test failure.
    }
  }

  // The manifest is the index of everything above; a failure to write it must
  // not mask the product error, so it only appends to artifact-errors.txt.
  try {
    const manifest = buildFailureArtifactManifest({
      target,
      specFile: identity.specFile,
      fullTitle: identity.fullTitle,
      attempt,
      durationMs,
      observedRendererLabel: observedRendererLabel(source),
      files,
      inputActions: trace,
      window: windowRect,
      dpr: dpr ?? null,
    });
    await writeFile(
      resolve(directory, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  } catch (error: unknown) {
    try {
      await appendFile(
        resolve(directory, "artifact-errors.txt"),
        `manifest.json: ${artifactError(error)}\n`,
      );
    } catch {
      // The original test failure remains the only error reported by WDIO.
    }
  }
}

type EvidenceWriter = (
  kind: string,
  filename: string,
  contents: string | Uint8Array,
  perFileCap: number,
) => Promise<void>;

type SupplementalEvidenceCollector = (
  driver: ArtifactDriver,
  writeText: EvidenceWriter,
  noteError: (artifact: string, error: unknown) => void,
) => Promise<void>;

const collectWebSupplementalEvidence: SupplementalEvidenceCollector = async (
  driver,
  writeText,
  noteError,
) => {
  if (driver.getBrowserLogs !== undefined) {
    try {
      const logs = await driver.getBrowserLogs();
      await writeText(
        "browser-console",
        "browser-console.log",
        evidenceText(logs),
        TEXT_LOG_MAX_BYTES,
      );
    } catch (error: unknown) {
      noteError("browser-console.log", error);
    }
  }
  if (driver.getCurrentUrl !== undefined) {
    try {
      const url = await driver.getCurrentUrl();
      await writeText(
        "current-url",
        "current-url.txt",
        `${redactUrlCredentials(url)}\n`,
        TEXT_LOG_MAX_BYTES,
      );
    } catch (error: unknown) {
      noteError("current-url.txt", error);
    }
  }
};

const collectMacOsSupplementalEvidence: SupplementalEvidenceCollector = async (
  driver,
  writeText,
  noteError,
) => {
  if (driver.getAppiumLogs !== undefined) {
    try {
      const logs = await driver.getAppiumLogs();
      await writeText(
        "appium-wda-log",
        "appium-wda.log",
        evidenceText(logs),
        TEXT_LOG_MAX_BYTES,
      );
    } catch (error: unknown) {
      noteError("appium-wda.log", error);
    }
  }
  if (driver.getAppState !== undefined) {
    try {
      const state = await driver.getAppState();
      await writeText(
        "app-state",
        "app-state.txt",
        `${evidenceText(state)}\n`,
        TEXT_LOG_MAX_BYTES,
      );
    } catch (error: unknown) {
      noteError("app-state.txt", error);
    }
  }
};

const collectNoSupplementalEvidence: SupplementalEvidenceCollector = async () =>
  undefined;

const SUPPLEMENTAL_EVIDENCE_COLLECTORS: Record<
  EvidenceAdapterKey,
  SupplementalEvidenceCollector
> = {
  "web-webdriver": collectWebSupplementalEvidence,
  "macos-appium": collectMacOsSupplementalEvidence,
  "ios-appium": collectNoSupplementalEvidence,
  "android-appium": collectNoSupplementalEvidence,
};

async function collectTargetEvidence(
  target: Readonly<E2ETarget>,
  driver: ArtifactDriver,
  writeText: EvidenceWriter,
  noteError: (artifact: string, error: unknown) => void,
): Promise<void> {
  await SUPPLEMENTAL_EVIDENCE_COLLECTORS[evidenceAdapterKey(target)](
    driver,
    writeText,
    noteError,
  );
}

/**
 * Opt-in native screen recording, only for macOS and only when the config
 * enabled it. `afterTest` runs on failure, so a captured recording is always a
 * failing/retried native run's evidence. Excluded from the diagnostics budget.
 */
async function collectNativeVideo(
  target: Readonly<E2ETarget>,
  driver: ArtifactDriver,
  options: FailureArtifactOptions,
  writeBinary: (
    kind: string,
    filename: string,
    contents: Buffer,
    countAgainstBudget: boolean,
  ) => Promise<void>,
  noteError: (artifact: string, error: unknown) => void,
): Promise<void> {
  if (
    options.captureNativeVideo !== true ||
    !EVIDENCE_ADAPTER_METADATA[evidenceAdapterKey(target)]
      .capturesFailureVideo ||
    driver.captureScreenRecording === undefined
  ) {
    return;
  }
  try {
    const base64 = await driver.captureScreenRecording();
    await writeBinary(
      "screen-recording",
      "screen-recording.mp4",
      Buffer.from(base64, "base64"),
      false,
    );
  } catch (error: unknown) {
    noteError("screen-recording.mp4", error);
  }
}

async function referenceVisualEvidence(
  artifactsRoot: string,
  execution: ExecutionContext,
  directory: string,
  recordFile: (kind: string, relativePath: string, bytes: number) => void,
  budget: DiagnosticBudget,
): Promise<void> {
  const referenced = await collectVisualEvidence(artifactsRoot, execution);
  for (const artifact of referenced) {
    const relativePath = relative(directory, artifact.absolutePath)
      .split(sep)
      .join("/");
    recordFile(artifact.kind, relativePath, artifact.bytes);
    budget.reserve(artifact.bytes);
  }
}

function evidenceText(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch (error: unknown) {
    return `Unserializable evidence: ${artifactError(error)}`;
  }
}

async function recordUnexpectedCollectionError(
  execution: ExecutionContext,
  identity: FailureArtifactIdentity,
  attempt: number,
  options: FailureArtifactOptions,
  error: unknown,
): Promise<void> {
  try {
    const directory = failureArtifactDirAtRoot(
      resolve(options.artifactsRoot ?? defaultArtifactsRoot),
      execution,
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
  execution: ExecutionContext,
  options: FailureArtifactOptions = {},
): FailureArtifactHooks {
  if (execution.profile.targetId !== target.id) {
    throw new Error(
      `Execution profile ${JSON.stringify(execution.profile.key)} belongs to ${JSON.stringify(execution.profile.targetId)}, not ${JSON.stringify(target.id)}`,
    );
  }
  const evidenceMetadata =
    EVIDENCE_ADAPTER_METADATA[evidenceAdapterKey(target)];
  const wantsNativeVideo =
    options.captureNativeVideo === true &&
    evidenceMetadata.capturesFailureVideo;
  return {
    beforeTest(): void {
      clearActionTrace();
      clearArtifactErrors();
      // Arm the native recording at the START of the attempt so the failure-path
      // `stopRecordingScreen` returns a clip that spans it. Best-effort: a start
      // failure must never break the test, so it is fire-and-forget with the
      // rejection swallowed.
      if (wantsNativeVideo) {
        const driver = options.driver ?? globalArtifactDriver(target);
        void driver.beginScreenRecording?.().catch(() => undefined);
      }
    },
    async afterTest(_test, context, result): Promise<void> {
      if (result.passed) return;
      const attempt = result.retries.attempts + 1;
      const durationMs = Number.isFinite(result.duration) ? result.duration : 0;
      let identity: FailureArtifactIdentity;
      try {
        identity = artifactIdentity(context);
      } catch {
        return;
      }
      try {
        await collectFailureArtifacts(
          target,
          execution,
          identity,
          attempt,
          durationMs,
          options,
        );
      } catch (error: unknown) {
        await recordUnexpectedCollectionError(
          execution,
          identity,
          attempt,
          options,
          error,
        );
      }
    },
  };
}
