/// <reference path="../../types/wdio-native-pointer.d.ts" />

import type { Capabilities, Services } from "@wdio/types";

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

export interface NativePointerServiceBrowser {
  readonly tauri?: {
    readonly execute?: NativeTauriExecutor["execute"];
  };
  addCommand(name: string, command: RegisteredCommand): void;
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
    super(`Native pointer ${detail.command} failed: ${detail.message}`, {
      cause: detail,
    });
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

async function invokeCapabilities(
  browser: NativePointerServiceBrowser,
): Promise<NativePointerCapabilities> {
  const tauri = requireTauriExecutor(browser);
  let envelope: unknown;
  try {
    envelope = await tauri.execute(
      INVOKE_WITHOUT_PAYLOAD_SCRIPT,
      "plugin:glaze-e2e-native-pointer|capabilities",
      NATIVE_POINTER_INVOKE_RESOLVED,
      NATIVE_POINTER_INVOKE_REJECTED,
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "capabilities", null);
  }
  const value = unwrapInvokeEnvelope(envelope, "capabilities", null);
  return parseResolvedCapabilities(value);
}

async function invokePerform(
  browser: NativePointerServiceBrowser,
  request: NativePointerProgramRequest,
): Promise<NativePerformSuccess> {
  const tauri = requireTauriExecutor(browser);
  let envelope: unknown;
  try {
    envelope = await tauri.execute(
      INVOKE_WITH_PAYLOAD_SCRIPT,
      "plugin:glaze-e2e-native-pointer|perform",
      { request },
      NATIVE_POINTER_INVOKE_RESOLVED,
      NATIVE_POINTER_INVOKE_REJECTED,
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "perform", request.programId);
  }
  const value = unwrapInvokeEnvelope(envelope, "perform", request.programId);
  return parseResolvedPerform(value, request.programId);
}

async function invokeRelease(
  browser: NativePointerServiceBrowser,
): Promise<NativeReleaseSuccess> {
  const tauri = requireTauriExecutor(browser);
  let envelope: unknown;
  try {
    envelope = await tauri.execute(
      INVOKE_WITHOUT_PAYLOAD_SCRIPT,
      "plugin:glaze-e2e-native-pointer|release_all",
      NATIVE_POINTER_INVOKE_RESOLVED,
      NATIVE_POINTER_INVOKE_REJECTED,
    );
  } catch (reason: unknown) {
    throwParsedRejection(reason, "release_all", null);
  }
  const value = unwrapInvokeEnvelope(envelope, "release_all", null);
  return parseResolvedRelease(value);
}

export class GlazeNativePointerService implements Services.ServiceInstance {
  private capabilitiesPromise: Promise<NativePointerCapabilities> | undefined;

  before(
    _capabilities:
      | Capabilities.RequestedStandaloneCapabilities
      | Capabilities.RequestedMultiremoteCapabilities,
    _specs: string[],
    browser: NativePointerServiceBrowser,
  ): void {
    browser.addCommand(
      "glazePerformNativePointer",
      async (request: unknown): Promise<NativePerformSuccess> =>
        await this.perform(browser, request),
    );
    browser.addCommand(
      "glazeReleaseNativePointer",
      async (): Promise<NativeReleaseSuccess> => await this.release(browser),
    );
  }

  private async negotiateCapabilities(
    browser: NativePointerServiceBrowser,
  ): Promise<NativePointerCapabilities> {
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
    browser: NativePointerServiceBrowser,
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
    browser: NativePointerServiceBrowser,
  ): Promise<NativeReleaseSuccess> {
    await this.negotiateCapabilities(browser);
    return await invokeRelease(browser);
  }
}
