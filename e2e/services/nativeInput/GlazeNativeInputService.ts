/// <reference path="../../types/wdio-native-input.d.ts" />

import type { Capabilities, Services } from "@wdio/types";

import {
  createInputReleaseFailureAttempt,
  performAndReleaseInputActions,
} from "../../harness/core/input/transport/lifecycle.ts";
import {
  parseNativeInputCapabilities,
  parseNativeInputError,
  parseNativePerformSuccess,
  parseNativePointerProgramRequest,
  parseNativeReleaseSuccess,
  type NativeInputCapabilities,
  type NativeInputCommand,
  type NativeInputError,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
  type NativeReleaseSuccess,
} from "./protocol.ts";

type RegisteredCommand = (...args: never[]) => unknown;

export const NATIVE_INPUT_INVOKE_RESOLVED = "glaze-native-input:resolved";
export const NATIVE_INPUT_INVOKE_REJECTED = "glaze-native-input:rejected";

export interface NativeInputResolvedInvokeEnvelope {
  readonly kind: typeof NATIVE_INPUT_INVOKE_RESOLVED;
  readonly value: unknown;
}

export interface NativeInputRejectedInvokeEnvelope {
  readonly kind: typeof NATIVE_INPUT_INVOKE_REJECTED;
  readonly reason: unknown;
}

export type NativeInputInvokeEnvelope =
  | NativeInputResolvedInvokeEnvelope
  | NativeInputRejectedInvokeEnvelope;

type UnknownRecord = Readonly<Record<string, unknown>>;

function isUnknownRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invokeEnvelopeRecord(value: unknown): UnknownRecord {
  if (!isUnknownRecord(value)) {
    throw new Error("Invalid native input invoke envelope: expected an object");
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
        `Invalid native input invoke envelope: unexpected field ${key}`,
      );
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(candidate, key)) {
      throw new Error(
        `Invalid native input invoke envelope: missing field ${key}`,
      );
    }
  }
}

export function parseNativeInputInvokeEnvelope(
  value: unknown,
): NativeInputInvokeEnvelope {
  const candidate = invokeEnvelopeRecord(value);
  if (candidate.kind === NATIVE_INPUT_INVOKE_RESOLVED) {
    exactInvokeEnvelopeKeys(candidate, ["kind", "value"]);
    return {
      kind: NATIVE_INPUT_INVOKE_RESOLVED,
      value: candidate.value,
    };
  }
  if (candidate.kind === NATIVE_INPUT_INVOKE_REJECTED) {
    exactInvokeEnvelopeKeys(candidate, ["kind", "reason"]);
    return {
      kind: NATIVE_INPUT_INVOKE_REJECTED,
      reason: candidate.reason,
    };
  }
  throw new Error(
    "Invalid native input invoke envelope: expected a stable kind",
  );
}

interface NativeTauriApis {
  readonly core: {
    readonly invoke: (command: string, payload?: unknown) => Promise<unknown>;
  };
}

interface NativeTauriExecutor {
  execute<ReturnValue, InnerArguments extends unknown[]>(
    script: (
      tauri: NativeTauriApis,
      ...innerArguments: InnerArguments
    ) => ReturnValue,
    ...args: InnerArguments
  ): Promise<ReturnValue>;
}

export interface NativeInputServiceBrowser {
  readonly tauri?: {
    readonly execute?: NativeTauriExecutor["execute"];
  };
  addCommand(name: string, command: RegisteredCommand): void;
}

export interface NativeInputCleanupEvidence {
  readonly performFailure: unknown;
  readonly cleanupFailure: unknown;
}

const CLEANUP_EVIDENCE = new WeakMap<object, NativeInputCleanupEvidence>();

function hasReferenceIdentity(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

export function getNativeInputCleanupEvidence(
  thrown: unknown,
): NativeInputCleanupEvidence | undefined {
  return hasReferenceIdentity(thrown)
    ? CLEANUP_EVIDENCE.get(thrown)
    : undefined;
}

export class NativeInputPerformAndCleanupError extends Error {
  readonly performFailure: unknown;
  readonly cleanupFailure: unknown;

  constructor(performFailure: unknown, cleanupFailure: unknown) {
    super("Native input perform and cleanup both failed", {
      cause: performFailure,
    });
    this.name = "NativeInputPerformAndCleanupError";
    this.performFailure = performFailure;
    this.cleanupFailure = cleanupFailure;
  }
}

export class NativeInputCommandError extends Error {
  readonly detail: NativeInputError;

  constructor(detail: NativeInputError) {
    super(`Native input ${detail.command} failed: ${detail.message}`, {
      cause: detail,
    });
    this.name = "NativeInputCommandError";
    this.detail = detail;
  }
}

function expectedCommand(
  detail: NativeInputError,
  command: NativeInputCommand,
): void {
  if (detail.command !== command) {
    throw new Error(
      `Invalid native input protocol value: expected native command ${command}, received ${detail.command}`,
    );
  }
}

function expectedProgramId(
  detail: NativeInputError,
  programId: string | null,
): void {
  if (detail.programId !== programId) {
    throw new Error(
      `Invalid native input protocol value: expected programId ${String(programId)}, received ${String(detail.programId)}`,
    );
  }
}

function parsedNativeError(
  value: unknown,
  command: NativeInputCommand,
  programId: string | null,
): NativeInputCommandError {
  const detail = parseNativeInputError(value);
  expectedCommand(detail, command);
  expectedProgramId(detail, programId);
  return new NativeInputCommandError(detail);
}

function tryParseNativeError(value: unknown): NativeInputError | undefined {
  try {
    return parseNativeInputError(value);
  } catch {
    return undefined;
  }
}

function isStructuredRejection(value: unknown): boolean {
  return typeof value === "object" && value !== null;
}

function throwParsedRejection(
  reason: unknown,
  command: NativeInputCommand,
  programId: string | null,
): never {
  if (reason instanceof Error || !isStructuredRejection(reason)) {
    throw reason;
  }
  throw parsedNativeError(reason, command, programId);
}

function unwrapInvokeEnvelope(
  value: unknown,
  command: NativeInputCommand,
  programId: string | null,
): unknown {
  const envelope = parseNativeInputInvokeEnvelope(value);
  if (envelope.kind === NATIVE_INPUT_INVOKE_REJECTED) {
    throwParsedRejection(envelope.reason, command, programId);
  }
  return envelope.value;
}

function parseResolvedCapabilities(value: unknown): NativeInputCapabilities {
  const detail = tryParseNativeError(value);
  if (detail !== undefined) {
    expectedCommand(detail, "capabilities");
    expectedProgramId(detail, null);
    throw new NativeInputCommandError(detail);
  }
  return parseNativeInputCapabilities(value);
}

function parseResolvedPerform(
  value: unknown,
  programId: string,
): NativePerformSuccess {
  const detail = tryParseNativeError(value);
  if (detail !== undefined) {
    expectedCommand(detail, "perform");
    expectedProgramId(detail, programId);
    throw new NativeInputCommandError(detail);
  }
  const result = parseNativePerformSuccess(value);
  if (result.programId !== programId) {
    throw new Error(
      `Invalid native input protocol value at perform.programId: expected ${programId}, received ${result.programId}`,
    );
  }
  return result;
}

function parseResolvedRelease(value: unknown): NativeReleaseSuccess {
  const detail = tryParseNativeError(value);
  if (detail !== undefined) {
    expectedCommand(detail, "release_all");
    expectedProgramId(detail, null);
    throw new NativeInputCommandError(detail);
  }
  return parseNativeReleaseSuccess(value);
}

function requireTauriExecutor(
  browser: NativeInputServiceBrowser,
): NativeTauriExecutor {
  const execute = browser.tauri?.execute;
  if (typeof execute !== "function") {
    throw new Error("browser.tauri.execute is unavailable");
  }
  return { execute };
}

async function invokeCapabilities(
  browser: NativeInputServiceBrowser,
): Promise<NativeInputCapabilities> {
  const tauri = requireTauriExecutor(browser);
  let envelope: unknown;
  try {
    envelope = await tauri.execute(
      async ({ core }, resolvedKind, rejectedKind) => {
        try {
          return {
            kind: resolvedKind,
            value: await core.invoke("plugin:glaze-e2e-input|capabilities"),
          };
        } catch (reason: unknown) {
          return { kind: rejectedKind, reason };
        }
      },
      NATIVE_INPUT_INVOKE_RESOLVED,
      NATIVE_INPUT_INVOKE_REJECTED,
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "capabilities", null);
  }
  const value = unwrapInvokeEnvelope(envelope, "capabilities", null);
  return parseResolvedCapabilities(value);
}

async function invokePerform(
  browser: NativeInputServiceBrowser,
  request: NativePointerProgramRequest,
): Promise<NativePerformSuccess> {
  const tauri = requireTauriExecutor(browser);
  let envelope: unknown;
  try {
    envelope = await tauri.execute(
      async ({ core }, validatedRequest, resolvedKind, rejectedKind) => {
        try {
          return {
            kind: resolvedKind,
            value: await core.invoke("plugin:glaze-e2e-input|perform", {
              request: validatedRequest,
            }),
          };
        } catch (reason: unknown) {
          return { kind: rejectedKind, reason };
        }
      },
      request,
      NATIVE_INPUT_INVOKE_RESOLVED,
      NATIVE_INPUT_INVOKE_REJECTED,
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "perform", request.programId);
  }
  const value = unwrapInvokeEnvelope(envelope, "perform", request.programId);
  return parseResolvedPerform(value, request.programId);
}

async function invokeRelease(
  browser: NativeInputServiceBrowser,
): Promise<NativeReleaseSuccess> {
  const tauri = requireTauriExecutor(browser);
  let envelope: unknown;
  try {
    envelope = await tauri.execute(
      async ({ core }, resolvedKind, rejectedKind) => {
        try {
          return {
            kind: resolvedKind,
            value: await core.invoke("plugin:glaze-e2e-input|release_all"),
          };
        } catch (reason: unknown) {
          return { kind: rejectedKind, reason };
        }
      },
      NATIVE_INPUT_INVOKE_RESOLVED,
      NATIVE_INPUT_INVOKE_REJECTED,
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "release_all", null);
  }
  const value = unwrapInvokeEnvelope(envelope, "release_all", null);
  return parseResolvedRelease(value);
}

export class GlazeNativeInputService implements Services.ServiceInstance {
  private capabilitiesPromise: Promise<NativeInputCapabilities> | undefined;

  before(
    _capabilities:
      | Capabilities.RequestedStandaloneCapabilities
      | Capabilities.RequestedMultiremoteCapabilities,
    _specs: string[],
    browser: NativeInputServiceBrowser,
  ): void {
    browser.addCommand(
      "glazePerformNativeInput",
      async (request: unknown): Promise<NativePerformSuccess> =>
        await this.perform(browser, request),
    );
    browser.addCommand(
      "glazeReleaseNativeInput",
      async (): Promise<NativeReleaseSuccess> => await this.release(browser),
    );
  }

  private async negotiateCapabilities(
    browser: NativeInputServiceBrowser,
  ): Promise<NativeInputCapabilities> {
    const cached = this.capabilitiesPromise;
    if (cached !== undefined) return await cached;

    const handshake = invokeCapabilities(browser);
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
    browser: NativeInputServiceBrowser,
    rawRequest: unknown,
  ): Promise<NativePerformSuccess> {
    const request = parseNativePointerProgramRequest(rawRequest);
    await this.negotiateCapabilities(browser);

    let result: NativePerformSuccess | undefined;
    const attempt = createInputReleaseFailureAttempt();
    try {
      await performAndReleaseInputActions(
        async () => {
          result = await invokePerform(browser, request);
        },
        async () => {
          await invokeRelease(browser);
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
      const serviceEvidence: NativeInputCleanupEvidence = {
        performFailure: evidence.performFailure,
        cleanupFailure: evidence.releaseFailure,
      };
      if (hasReferenceIdentity(evidence.performFailure)) {
        if (!hasReferenceIdentity(error)) {
          throw new Error(
            "Native input lifecycle lost the perform failure identity",
          );
        }
        CLEANUP_EVIDENCE.set(error, serviceEvidence);
        throw error;
      }
      const combined = new NativeInputPerformAndCleanupError(
        evidence.performFailure,
        evidence.releaseFailure,
      );
      CLEANUP_EVIDENCE.set(combined, serviceEvidence);
      throw combined;
    }

    if (result === undefined) {
      throw new Error("Native input perform completed without a result");
    }
    return result;
  }

  private async release(
    browser: NativeInputServiceBrowser,
  ): Promise<NativeReleaseSuccess> {
    await this.negotiateCapabilities(browser);
    return await invokeRelease(browser);
  }
}
