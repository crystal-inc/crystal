import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { Capabilities, Options, Services } from "@wdio/types";

import {
  createInputReleaseFailureAttempt,
  performAndReleaseInputActions,
} from "../../harness/core/input/transport/lifecycle.ts";
import {
  parseNativePointerCapabilities,
  parseNativePointerError,
  parseNativePerformSuccess,
  parseNativePointerProgramRequest,
  parseNativeReleaseSuccess,
  type NativePointerCapabilities,
  type NativePointerCommand,
  type NativePointerError,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
  type NativeReleaseSuccess,
} from "./protocol.ts";
import {
  NativePointerDirectEvalClient,
  type NativePointerDirectEvalClientOptions,
} from "./directEval.ts";

type RegisteredCommand = (...args: never[]) => unknown;

export const NATIVE_POINTER_INVOKE_RESOLVED = "glaze-native-pointer:resolved";
export const NATIVE_POINTER_INVOKE_REJECTED = "glaze-native-pointer:rejected";

export interface NativePointerResolvedInvokeEnvelope {
  readonly kind: typeof NATIVE_POINTER_INVOKE_RESOLVED;
  readonly value: unknown;
}

export interface NativePointerRejectedInvokeEnvelope {
  readonly kind: typeof NATIVE_POINTER_INVOKE_REJECTED;
  readonly reason: unknown;
}

export type NativePointerInvokeEnvelope =
  | NativePointerResolvedInvokeEnvelope
  | NativePointerRejectedInvokeEnvelope;

type UnknownRecord = Readonly<Record<string, unknown>>;

function isUnknownRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invokeEnvelopeRecord(value: unknown): UnknownRecord {
  if (!isUnknownRecord(value)) {
    throw new Error(
      "Invalid native pointer invoke envelope: expected an object",
    );
  }
  return value;
}

function exactInvokeEnvelopeKeys(
  candidate: UnknownRecord,
  expectedKeys: readonly string[],
): void {
  const expected = new Set(expectedKeys);
  for (const key of Object.keys(candidate)) {
    if (!expected.has(key)) {
      throw new Error(
        `Invalid native pointer invoke envelope: unexpected field ${key}`,
      );
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(candidate, key)) {
      throw new Error(
        `Invalid native pointer invoke envelope: missing field ${key}`,
      );
    }
  }
}

export function parseNativePointerInvokeEnvelope(
  value: unknown,
): NativePointerInvokeEnvelope {
  const candidate = invokeEnvelopeRecord(value);
  if (candidate.kind === NATIVE_POINTER_INVOKE_RESOLVED) {
    exactInvokeEnvelopeKeys(candidate, ["kind", "value"]);
    return {
      kind: NATIVE_POINTER_INVOKE_RESOLVED,
      value: candidate.value,
    };
  }
  if (candidate.kind === NATIVE_POINTER_INVOKE_REJECTED) {
    exactInvokeEnvelopeKeys(candidate, ["kind", "reason"]);
    return {
      kind: NATIVE_POINTER_INVOKE_REJECTED,
      reason: candidate.reason,
    };
  }
  throw new Error(
    "Invalid native pointer invoke envelope: expected a stable kind",
  );
}

interface NativeTauriExecutor {
  execute(script: string, ...args: readonly unknown[]): Promise<unknown>;
}

interface NativePointerInvoker {
  invoke(command: string, payload?: unknown): Promise<unknown>;
}

export interface NativePointerServiceBrowser {
  readonly tauri?: {
    readonly execute?: NativeTauriExecutor["execute"];
  };
  addCommand(name: string, command: RegisteredCommand): void;
}

export interface GlazeNativePointerServiceOptions {
  readonly directEval?: NativePointerDirectEvalClientOptions;
  readonly applicationPath?: string;
}

function optionalNonNegativeInteger(
  candidate: UnknownRecord,
  key: keyof NativePointerDirectEvalClientOptions,
): number | undefined {
  const value = candidate[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `Invalid native pointer service options: directEval.${key} must be a non-negative safe integer`,
    );
  }
  return value;
}

function parseDirectEvalOptions(
  value: unknown,
): NativePointerDirectEvalClientOptions {
  if (!isUnknownRecord(value)) {
    throw new Error(
      "Invalid native pointer service options: directEval must be an object",
    );
  }
  const allowedKeys = new Set([
    "baseUrl",
    "fetcher",
    "commandTimeoutMs",
    "readinessTimeoutMs",
    "pollIntervalMs",
  ]);
  const unexpectedKey = Object.keys(value).find((key) => !allowedKeys.has(key));
  if (unexpectedKey !== undefined) {
    throw new Error(
      `Invalid native pointer service options: unexpected directEval field ${unexpectedKey}`,
    );
  }

  if (typeof value.baseUrl !== "string") {
    throw new Error(
      "Invalid native pointer service options: directEval.baseUrl must be a string",
    );
  }
  if (value.fetcher !== undefined && typeof value.fetcher !== "function") {
    throw new Error(
      "Invalid native pointer service options: directEval.fetcher must be a function",
    );
  }

  const commandTimeoutMs = optionalNonNegativeInteger(
    value,
    "commandTimeoutMs",
  );
  const readinessTimeoutMs = optionalNonNegativeInteger(
    value,
    "readinessTimeoutMs",
  );
  const pollIntervalMs = optionalNonNegativeInteger(value, "pollIntervalMs");
  return {
    baseUrl: value.baseUrl,
    ...(value.fetcher === undefined
      ? {}
      : {
          fetcher:
            value.fetcher as NativePointerDirectEvalClientOptions["fetcher"],
        }),
    ...(commandTimeoutMs === undefined ? {} : { commandTimeoutMs }),
    ...(readinessTimeoutMs === undefined ? {} : { readinessTimeoutMs }),
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
  };
}

function parseServiceOptions(value: unknown): GlazeNativePointerServiceOptions {
  if (!isUnknownRecord(value)) {
    throw new Error(
      "Invalid native pointer service options: expected an object",
    );
  }
  const keys = Object.keys(value);
  if (
    keys.some(
      (key) => key !== "directEval" && key !== "applicationPath",
    )
  ) {
    throw new Error(
      "Invalid native pointer service options: unexpected top-level field",
    );
  }
  if (
    value.applicationPath !== undefined &&
    (typeof value.applicationPath !== "string" ||
      value.applicationPath.length === 0)
  ) {
    throw new Error(
      "Invalid native pointer service options: applicationPath must be a non-empty string",
    );
  }
  return {
    ...(value.directEval === undefined
      ? {}
      : { directEval: parseDirectEvalOptions(value.directEval) }),
    ...(value.applicationPath === undefined
      ? {}
      : { applicationPath: value.applicationPath }),
  };
}

export type NativeApplicationActivator = (
  applicationPath: string,
) => Promise<void>;

const execFileAsync = promisify(execFile);

async function activatePackagedApplication(
  applicationPath: string,
): Promise<void> {
  await execFileAsync("/usr/bin/open", ["-a", applicationPath]);
}

export interface NativePointerCleanupEvidence {
  readonly performFailure: unknown;
  readonly cleanupFailure: unknown;
}

const CLEANUP_EVIDENCE = new WeakMap<object, NativePointerCleanupEvidence>();

function hasReferenceIdentity(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

export function getNativePointerCleanupEvidence(
  thrown: unknown,
): NativePointerCleanupEvidence | undefined {
  return hasReferenceIdentity(thrown)
    ? CLEANUP_EVIDENCE.get(thrown)
    : undefined;
}

export class NativePointerPerformAndCleanupError extends Error {
  readonly performFailure: unknown;
  readonly cleanupFailure: unknown;

  constructor(performFailure: unknown, cleanupFailure: unknown) {
    super("Native pointer perform and cleanup both failed", {
      cause: performFailure,
    });
    this.name = "NativePointerPerformAndCleanupError";
    this.performFailure = performFailure;
    this.cleanupFailure = cleanupFailure;
  }
}

export class NativePointerCommandError extends Error {
  readonly detail: NativePointerError;

  constructor(detail: NativePointerError) {
    const platformContext =
      detail.platformReason === null ? "" : ` (${detail.platformReason})`;
    super(
      `Native pointer ${detail.command} failed: ${detail.message}${platformContext}`,
      { cause: detail },
    );
    this.name = "NativePointerCommandError";
    this.detail = detail;
  }
}

function expectedCommand(
  detail: NativePointerError,
  command: NativePointerCommand,
): void {
  if (detail.command !== command) {
    throw new Error(
      `Invalid native pointer protocol value: expected native command ${command}, received ${detail.command}`,
    );
  }
}

function expectedProgramId(
  detail: NativePointerError,
  programId: string | null,
): void {
  if (detail.programId !== programId) {
    throw new Error(
      `Invalid native pointer protocol value: expected programId ${String(programId)}, received ${String(detail.programId)}`,
    );
  }
}

function parsedNativeError(
  value: unknown,
  command: NativePointerCommand,
  programId: string | null,
): NativePointerCommandError {
  const detail = parseNativePointerError(value);
  expectedCommand(detail, command);
  expectedProgramId(detail, programId);
  return new NativePointerCommandError(detail);
}

function tryParseNativeError(value: unknown): NativePointerError | undefined {
  try {
    return parseNativePointerError(value);
  } catch {
    return undefined;
  }
}

function isStructuredRejection(value: unknown): boolean {
  return typeof value === "object" && value !== null;
}

function throwParsedRejection(
  reason: unknown,
  command: NativePointerCommand,
  programId: string | null,
): never {
  if (reason instanceof Error || !isStructuredRejection(reason)) {
    throw reason;
  }
  throw parsedNativeError(reason, command, programId);
}

function unwrapInvokeEnvelope(
  value: unknown,
  command: NativePointerCommand,
  programId: string | null,
): unknown {
  const envelope = parseNativePointerInvokeEnvelope(value);
  if (envelope.kind === NATIVE_POINTER_INVOKE_REJECTED) {
    throwParsedRejection(envelope.reason, command, programId);
  }
  return envelope.value;
}

function parseResolvedCapabilities(value: unknown): NativePointerCapabilities {
  const detail = tryParseNativeError(value);
  if (detail !== undefined) {
    expectedCommand(detail, "capabilities");
    expectedProgramId(detail, null);
    throw new NativePointerCommandError(detail);
  }
  return parseNativePointerCapabilities(value);
}

function parseResolvedPerform(
  value: unknown,
  programId: string,
): NativePerformSuccess {
  const detail = tryParseNativeError(value);
  if (detail !== undefined) {
    expectedCommand(detail, "perform");
    expectedProgramId(detail, programId);
    throw new NativePointerCommandError(detail);
  }
  const result = parseNativePerformSuccess(value);
  if (result.programId !== programId) {
    throw new Error(
      `Invalid native pointer protocol value at perform.programId: expected ${programId}, received ${result.programId}`,
    );
  }
  return result;
}

function parseResolvedRelease(value: unknown): NativeReleaseSuccess {
  const detail = tryParseNativeError(value);
  if (detail !== undefined) {
    expectedCommand(detail, "release_all");
    expectedProgramId(detail, null);
    throw new NativePointerCommandError(detail);
  }
  return parseNativeReleaseSuccess(value);
}

function requireTauriExecutor(
  browser: NativePointerServiceBrowser,
): NativeTauriExecutor {
  const execute = browser.tauri?.execute;
  if (typeof execute !== "function") {
    throw new Error("browser.tauri.execute is unavailable");
  }
  return { execute };
}

const INVOKE_WITHOUT_PAYLOAD_SCRIPT = `
const command = arguments[0];
const resolvedKind = arguments[1];
const rejectedKind = arguments[2];
try {
  return {
    kind: resolvedKind,
    value: await window.__TAURI__.core.invoke(command),
  };
} catch (reason) {
  return { kind: rejectedKind, reason };
}
`;

const INVOKE_WITH_PAYLOAD_SCRIPT = `
const command = arguments[0];
const payload = arguments[1];
const resolvedKind = arguments[2];
const rejectedKind = arguments[3];
try {
  return {
    kind: resolvedKind,
    value: await window.__TAURI__.core.invoke(command, payload),
  };
} catch (reason) {
  return { kind: rejectedKind, reason };
}
`;

function createTauriInvoker(
  browser: NativePointerServiceBrowser,
): NativePointerInvoker {
  return {
    async invoke(command: string, payload?: unknown): Promise<unknown> {
      const tauri = requireTauriExecutor(browser);
      if (payload === undefined) {
        return await tauri.execute(
          INVOKE_WITHOUT_PAYLOAD_SCRIPT,
          command,
          NATIVE_POINTER_INVOKE_RESOLVED,
          NATIVE_POINTER_INVOKE_REJECTED,
        );
      }
      return await tauri.execute(
        INVOKE_WITH_PAYLOAD_SCRIPT,
        command,
        payload,
        NATIVE_POINTER_INVOKE_RESOLVED,
        NATIVE_POINTER_INVOKE_REJECTED,
      );
    },
  };
}

async function createDirectEvalInvoker(
  options: NativePointerDirectEvalClientOptions,
): Promise<NativePointerInvoker> {
  const client = new NativePointerDirectEvalClient(options);
  await client.waitUntilReady();
  return {
    async invoke(command: string, payload: unknown = {}): Promise<unknown> {
      return await client.invoke(
        command,
        payload,
        NATIVE_POINTER_INVOKE_RESOLVED,
        NATIVE_POINTER_INVOKE_REJECTED,
      );
    },
  };
}

async function invokeCapabilities(
  invoker: NativePointerInvoker,
): Promise<NativePointerCapabilities> {
  let envelope: unknown;
  try {
    envelope = await invoker.invoke(
      "plugin:glaze-e2e-native-pointer|capabilities",
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "capabilities", null);
  }
  const value = unwrapInvokeEnvelope(envelope, "capabilities", null);
  return parseResolvedCapabilities(value);
}

async function invokePerform(
  invoker: NativePointerInvoker,
  request: NativePointerProgramRequest,
): Promise<NativePerformSuccess> {
  let envelope: unknown;
  try {
    envelope = await invoker.invoke("plugin:glaze-e2e-native-pointer|perform", {
      request,
    });
  } catch (reason: unknown) {
    throwParsedRejection(reason, "perform", request.programId);
  }
  const value = unwrapInvokeEnvelope(envelope, "perform", request.programId);
  return parseResolvedPerform(value, request.programId);
}

async function invokeRelease(
  invoker: NativePointerInvoker,
): Promise<NativeReleaseSuccess> {
  let envelope: unknown;
  try {
    envelope = await invoker.invoke(
      "plugin:glaze-e2e-native-pointer|release_all",
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "release_all", null);
  }
  const value = unwrapInvokeEnvelope(envelope, "release_all", null);
  return parseResolvedRelease(value);
}

export class GlazeNativePointerService implements Services.ServiceInstance {
  private capabilitiesPromise: Promise<NativePointerCapabilities> | undefined;
  private readonly serviceOptions: GlazeNativePointerServiceOptions;
  private readonly activateApplication: NativeApplicationActivator;

  constructor(
    options: WebdriverIO.ServiceOption = {},
    _capabilities?: Capabilities.ResolvedTestrunnerCapabilities,
    _config?: Options.WebdriverIO,
    activateApplication: NativeApplicationActivator =
      activatePackagedApplication,
  ) {
    this.serviceOptions = parseServiceOptions(options);
    this.activateApplication = activateApplication;
  }

  async before(
    _capabilities:
      | Capabilities.RequestedStandaloneCapabilities
      | Capabilities.RequestedMultiremoteCapabilities,
    _specs: string[],
    browser: NativePointerServiceBrowser,
  ): Promise<void> {
    if (this.serviceOptions.applicationPath !== undefined) {
      await this.activateApplication(this.serviceOptions.applicationPath);
    }
    const invoker =
      this.serviceOptions.directEval === undefined
        ? createTauriInvoker(browser)
        : await createDirectEvalInvoker(this.serviceOptions.directEval);
    browser.addCommand(
      "glazePerformNativePointer",
      async (request: unknown): Promise<NativePerformSuccess> =>
        await this.perform(invoker, request),
    );
    browser.addCommand(
      "glazeReleaseNativePointer",
      async (): Promise<NativeReleaseSuccess> => await this.release(invoker),
    );
  }

  private async negotiateCapabilities(
    invoker: NativePointerInvoker,
  ): Promise<NativePointerCapabilities> {
    const cached = this.capabilitiesPromise;
    if (cached !== undefined) return await cached;

    const handshake = invokeCapabilities(invoker);
    this.capabilitiesPromise = handshake;
    try {
      return await handshake;
    } catch (error: unknown) {
      if (this.capabilitiesPromise === handshake) {
        this.capabilitiesPromise = undefined;
      }
      throw error;
    }
  }

  private async perform(
    invoker: NativePointerInvoker,
    rawRequest: unknown,
  ): Promise<NativePerformSuccess> {
    const request = parseNativePointerProgramRequest(rawRequest);
    await this.negotiateCapabilities(invoker);

    let result: NativePerformSuccess | undefined;
    const attempt = createInputReleaseFailureAttempt();
    try {
      await performAndReleaseInputActions(
        async () => {
          result = await invokePerform(invoker, request);
        },
        async () => {
          await invokeRelease(invoker);
        },
        attempt,
      );
    } catch (error: unknown) {
      const evidence = attempt.consume(error);
      if (evidence === undefined) {
        if (hasReferenceIdentity(error)) {
          CLEANUP_EVIDENCE.delete(error);
        }
        throw error;
      }
      const serviceEvidence: NativePointerCleanupEvidence = {
        performFailure: evidence.performFailure,
        cleanupFailure: evidence.releaseFailure,
      };
      if (hasReferenceIdentity(evidence.performFailure)) {
        if (!hasReferenceIdentity(error)) {
          throw new Error(
            "Native pointer lifecycle lost the perform failure identity",
          );
        }
        CLEANUP_EVIDENCE.set(error, serviceEvidence);
        throw error;
      }
      const combined = new NativePointerPerformAndCleanupError(
        evidence.performFailure,
        evidence.releaseFailure,
      );
      CLEANUP_EVIDENCE.set(combined, serviceEvidence);
      throw combined;
    }

    if (result === undefined) {
      throw new Error("Native pointer perform completed without a result");
    }
    return result;
  }

  private async release(
    invoker: NativePointerInvoker,
  ): Promise<NativeReleaseSuccess> {
    await this.negotiateCapabilities(invoker);
    return await invokeRelease(invoker);
  }
}
