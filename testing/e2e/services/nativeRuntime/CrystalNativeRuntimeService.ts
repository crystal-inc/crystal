import {
  parseOnboardingState,
  type OnboardingState,
} from './onboardingState.ts';
import {
  parseCanvasPointerReceiptRequest,
  parseCanvasPointerReceiptResult,
  type CanvasPointerReceiptResult,
} from './canvasPointerReceipt.ts';
import {
  parseSceneNodeSizeRequest,
  parseSceneNodeSizeResult,
  type SceneNodeSizeResult,
} from './sceneNodeSize.ts';
import {
  parseLayerWindowRequest,
  parseLayerWindowResult,
  type LayerWindowResult,
} from './layerWindow.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { Capabilities, Options, Services } from '@wdio/types';

import {
  createInputReleaseFailureAttempt,
  performAndReleaseInputActions,
  type InputReleaseFailureAttempt,
} from '../../harness/core/input/transport/lifecycle.ts';
import {
  parseNativeHeldPointerProgramRequest,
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
} from './pointerProtocol.ts';
import {
  NativeRuntimeDirectEvalClient,
  type NativeRuntimeDirectEvalClientOptions,
} from './directEval.ts';
import {
  NATIVE_PAGE_RUNTIME_SCRIPT,
  parseNativePageRuntimeResult,
  type NativePageRuntimeOperation,
} from './pageRuntime.ts';
import {
  parseNativeAccessibleControlActivationRequest,
  parseNativeAccessibleControlNameRequest,
  parseNativeAccessibleControlScrollRequest,
  parseNativeAccessibleControlValue,
  parseNativeRuntimeAck,
  parseNativeRuntimeIdentity,
  parseNativeSessionStorageFaultRequest,
  parseNativeSessionStorageFaults,
  parseNativeSessionStorageItemRequest,
  parseNativeSessionStorageKeyRequest,
  parseNativeSessionStorageValue,
  type NativeRuntimeAck,
  type NativeAccessibleControlValue,
  type NativeRuntimeIdentity,
  type NativeSessionStorageFaults,
  type NativeSessionStorageValue,
} from './runtimeProtocol.ts';
import type { NativeRendererPixel } from './runtimeCommands.ts';

type RegisteredCommand = (...args: never[]) => unknown;

export const NATIVE_RUNTIME_INVOKE_RESOLVED = 'crystal-native-runtime:resolved';
export const NATIVE_RUNTIME_INVOKE_REJECTED = 'crystal-native-runtime:rejected';

export interface NativeRuntimeResolvedInvokeEnvelope {
  readonly kind: typeof NATIVE_RUNTIME_INVOKE_RESOLVED;
  readonly value: unknown;
}

export interface NativeRuntimeRejectedInvokeEnvelope {
  readonly kind: typeof NATIVE_RUNTIME_INVOKE_REJECTED;
  readonly reason: unknown;
}

export type NativeRuntimeInvokeEnvelope =
  | NativeRuntimeResolvedInvokeEnvelope
  | NativeRuntimeRejectedInvokeEnvelope;

type UnknownRecord = Readonly<Record<string, unknown>>;

function isUnknownRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invokeEnvelopeRecord(value: unknown): UnknownRecord {
  if (!isUnknownRecord(value)) {
    throw new Error(
      'Invalid native runtime invoke envelope: expected an object',
    );
  }
  return value;
}

function nativeRendererPixel(value: unknown): NativeRendererPixel {
  const bytes =
    value instanceof Uint8Array
      ? value
      : value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : ArrayBuffer.isView(value)
          ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          : Array.isArray(value) &&
              value.every(
                (entry) =>
                  typeof entry === 'number' &&
                  Number.isInteger(entry) &&
                  entry >= 0 &&
                  entry <= 255,
              )
            ? Uint8Array.from(value)
            : null;
  if (bytes === null || bytes.length < 4) {
    throw new Error(
      'Native renderer pixel read must return at least four RGBA bytes',
    );
  }
  return Object.freeze({
    r: bytes[0]!,
    g: bytes[1]!,
    b: bytes[2]!,
    a: bytes[3]!,
  });
}

function nativePixelCoordinate(value: unknown, axis: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `Native renderer pixel ${axis} must be a non-negative safe integer`,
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
        `Invalid native runtime invoke envelope: unexpected field ${key}`,
      );
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(candidate, key)) {
      throw new Error(
        `Invalid native runtime invoke envelope: missing field ${key}`,
      );
    }
  }
}

export function parseNativeRuntimeInvokeEnvelope(
  value: unknown,
): NativeRuntimeInvokeEnvelope {
  const candidate = invokeEnvelopeRecord(value);
  if (candidate.kind === NATIVE_RUNTIME_INVOKE_RESOLVED) {
    exactInvokeEnvelopeKeys(candidate, ['kind', 'value']);
    return {
      kind: NATIVE_RUNTIME_INVOKE_RESOLVED,
      value: candidate.value,
    };
  }
  if (candidate.kind === NATIVE_RUNTIME_INVOKE_REJECTED) {
    exactInvokeEnvelopeKeys(candidate, ['kind', 'reason']);
    return {
      kind: NATIVE_RUNTIME_INVOKE_REJECTED,
      reason: candidate.reason,
    };
  }
  throw new Error(
    'Invalid native runtime invoke envelope: expected a stable kind',
  );
}

interface NativeTauriExecutor {
  execute(script: string, ...args: readonly unknown[]): Promise<unknown>;
}

interface NativeRuntimeInvoker {
  invoke(command: string, payload?: unknown): Promise<unknown>;
  executePage(
    operation: NativePageRuntimeOperation,
    payload?: unknown,
  ): Promise<unknown>;
}

export interface NativeRuntimeServiceBrowser {
  readonly tauri?: {
    readonly execute?: NativeTauriExecutor['execute'];
  };
  addCommand(name: string, command: RegisteredCommand): void;
}

export interface CrystalNativeRuntimeServiceOptions {
  readonly directEval?: NativeRuntimeDirectEvalClientOptions;
  readonly applicationPath?: string;
}

function optionalNonNegativeInteger(
  candidate: UnknownRecord,
  key: keyof NativeRuntimeDirectEvalClientOptions,
): number | undefined {
  const value = candidate[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `Invalid native runtime service options: directEval.${key} must be a non-negative safe integer`,
    );
  }
  return value;
}

function parseDirectEvalOptions(
  value: unknown,
): NativeRuntimeDirectEvalClientOptions {
  if (!isUnknownRecord(value)) {
    throw new Error(
      'Invalid native runtime service options: directEval must be an object',
    );
  }
  const allowedKeys = new Set([
    'baseUrl',
    'fetcher',
    'commandTimeoutMs',
    'readinessTimeoutMs',
    'pollIntervalMs',
  ]);
  const unexpectedKey = Object.keys(value).find((key) => !allowedKeys.has(key));
  if (unexpectedKey !== undefined) {
    throw new Error(
      `Invalid native runtime service options: unexpected directEval field ${unexpectedKey}`,
    );
  }

  if (typeof value.baseUrl !== 'string') {
    throw new Error(
      'Invalid native runtime service options: directEval.baseUrl must be a string',
    );
  }
  if (value.fetcher !== undefined && typeof value.fetcher !== 'function') {
    throw new Error(
      'Invalid native runtime service options: directEval.fetcher must be a function',
    );
  }

  const commandTimeoutMs = optionalNonNegativeInteger(
    value,
    'commandTimeoutMs',
  );
  const readinessTimeoutMs = optionalNonNegativeInteger(
    value,
    'readinessTimeoutMs',
  );
  const pollIntervalMs = optionalNonNegativeInteger(value, 'pollIntervalMs');
  return {
    baseUrl: value.baseUrl,
    ...(value.fetcher === undefined
      ? {}
      : {
          fetcher:
            value.fetcher as NativeRuntimeDirectEvalClientOptions['fetcher'],
        }),
    ...(commandTimeoutMs === undefined ? {} : { commandTimeoutMs }),
    ...(readinessTimeoutMs === undefined ? {} : { readinessTimeoutMs }),
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
  };
}

function parseServiceOptions(
  value: unknown,
): CrystalNativeRuntimeServiceOptions {
  if (!isUnknownRecord(value)) {
    throw new Error(
      'Invalid native runtime service options: expected an object',
    );
  }
  const keys = Object.keys(value);
  if (keys.some((key) => key !== 'directEval' && key !== 'applicationPath')) {
    throw new Error(
      'Invalid native runtime service options: unexpected top-level field',
    );
  }
  if (
    value.applicationPath !== undefined &&
    (typeof value.applicationPath !== 'string' ||
      value.applicationPath.length === 0)
  ) {
    throw new Error(
      'Invalid native runtime service options: applicationPath must be a non-empty string',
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
  await execFileAsync('/usr/bin/open', ['-a', applicationPath]);
}

export interface NativePointerCleanupEvidence {
  readonly performFailure: unknown;
  readonly cleanupFailure: unknown;
}

const CLEANUP_EVIDENCE = new WeakMap<object, NativePointerCleanupEvidence>();

function hasReferenceIdentity(value: unknown): value is object {
  return (
    (typeof value === 'object' && value !== null) || typeof value === 'function'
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
    super('Native pointer perform and cleanup both failed', {
      cause: performFailure,
    });
    this.name = 'NativePointerPerformAndCleanupError';
    this.performFailure = performFailure;
    this.cleanupFailure = cleanupFailure;
  }
}

export class NativePointerCommandError extends Error {
  readonly detail: NativePointerError;

  constructor(detail: NativePointerError) {
    const platformContext =
      detail.platformReason === null ? '' : ` (${detail.platformReason})`;
    super(
      `Native pointer ${detail.command} failed: ${detail.message}${platformContext}`,
      { cause: detail },
    );
    this.name = 'NativePointerCommandError';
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
  return typeof value === 'object' && value !== null;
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
  const envelope = parseNativeRuntimeInvokeEnvelope(value);
  if (envelope.kind === NATIVE_RUNTIME_INVOKE_REJECTED) {
    throwParsedRejection(envelope.reason, command, programId);
  }
  return envelope.value;
}

function parseResolvedCapabilities(value: unknown): NativePointerCapabilities {
  const detail = tryParseNativeError(value);
  if (detail !== undefined) {
    expectedCommand(detail, 'capabilities');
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
    expectedCommand(detail, 'perform');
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
    expectedCommand(detail, 'release_all');
    expectedProgramId(detail, null);
    throw new NativePointerCommandError(detail);
  }
  return parseNativeReleaseSuccess(value);
}

function throwNativePointerFailure(
  attempt: InputReleaseFailureAttempt,
  error: unknown,
): never {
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
        'Native pointer lifecycle lost the perform failure identity',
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

function requireTauriExecutor(
  browser: NativeRuntimeServiceBrowser,
): NativeTauriExecutor {
  const execute = browser.tauri?.execute;
  if (typeof execute !== 'function') {
    throw new Error('browser.tauri.execute is unavailable');
  }
  return { execute };
}

const JSON_SAFE_INVOKE_VALUE_SCRIPT = `
const jsonSafeInvokeValue = (value) => {
  if (value instanceof ArrayBuffer) {
    return Array.from(new Uint8Array(value));
  }
  if (ArrayBuffer.isView(value)) {
    return Array.from(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
    );
  }
  return value;
};
`;

const INVOKE_WITHOUT_PAYLOAD_SCRIPT = `
${JSON_SAFE_INVOKE_VALUE_SCRIPT}
const command = arguments[0];
const resolvedKind = arguments[1];
const rejectedKind = arguments[2];
try {
  return {
    kind: resolvedKind,
    value: jsonSafeInvokeValue(await window.__TAURI__.core.invoke(command)),
  };
} catch (reason) {
  return { kind: rejectedKind, reason };
}
`;

const INVOKE_WITH_PAYLOAD_SCRIPT = `
${JSON_SAFE_INVOKE_VALUE_SCRIPT}
const command = arguments[0];
const payload = arguments[1];
const resolvedKind = arguments[2];
const rejectedKind = arguments[3];
try {
  return {
    kind: resolvedKind,
    value: jsonSafeInvokeValue(
      await window.__TAURI__.core.invoke(command, payload),
    ),
  };
} catch (reason) {
  return { kind: rejectedKind, reason };
}
`;

function createTauriInvoker(
  browser: NativeRuntimeServiceBrowser,
): NativeRuntimeInvoker {
  return {
    async invoke(command: string, payload?: unknown): Promise<unknown> {
      const tauri = requireTauriExecutor(browser);
      if (payload === undefined) {
        return await tauri.execute(
          INVOKE_WITHOUT_PAYLOAD_SCRIPT,
          command,
          NATIVE_RUNTIME_INVOKE_RESOLVED,
          NATIVE_RUNTIME_INVOKE_REJECTED,
        );
      }
      return await tauri.execute(
        INVOKE_WITH_PAYLOAD_SCRIPT,
        command,
        payload,
        NATIVE_RUNTIME_INVOKE_RESOLVED,
        NATIVE_RUNTIME_INVOKE_REJECTED,
      );
    },
    async executePage(
      operation: NativePageRuntimeOperation,
      payload: unknown = {},
    ): Promise<unknown> {
      const tauri = requireTauriExecutor(browser);
      return await tauri.execute(
        NATIVE_PAGE_RUNTIME_SCRIPT,
        operation,
        payload,
      );
    },
  };
}

async function createDirectEvalInvoker(
  options: NativeRuntimeDirectEvalClientOptions,
): Promise<NativeRuntimeInvoker> {
  const client = new NativeRuntimeDirectEvalClient(options);
  await client.waitUntilReady();
  return {
    async invoke(command: string, payload: unknown = {}): Promise<unknown> {
      return await client.invoke(
        command,
        payload,
        NATIVE_RUNTIME_INVOKE_RESOLVED,
        NATIVE_RUNTIME_INVOKE_REJECTED,
      );
    },
    async executePage(
      operation: NativePageRuntimeOperation,
      payload: unknown = {},
    ): Promise<unknown> {
      return await client.executePage(operation, payload);
    },
  };
}

async function invokeCapabilities(
  invoker: NativeRuntimeInvoker,
): Promise<NativePointerCapabilities> {
  let envelope: unknown;
  try {
    envelope = await invoker.invoke('plugin:crystal-e2e-runtime|capabilities');
  } catch (reason: unknown) {
    throwParsedRejection(reason, 'capabilities', null);
  }
  const value = unwrapInvokeEnvelope(envelope, 'capabilities', null);
  return parseResolvedCapabilities(value);
}

async function invokePerform(
  invoker: NativeRuntimeInvoker,
  request: NativePointerProgramRequest,
): Promise<NativePerformSuccess> {
  let envelope: unknown;
  try {
    envelope = await invoker.invoke('plugin:crystal-e2e-runtime|perform', {
      request,
    });
  } catch (reason: unknown) {
    throwParsedRejection(reason, 'perform', request.programId);
  }
  const value = unwrapInvokeEnvelope(envelope, 'perform', request.programId);
  return parseResolvedPerform(value, request.programId);
}

async function invokeBeginHeld(
  invoker: NativeRuntimeInvoker,
  request: NativePointerProgramRequest,
): Promise<NativePerformSuccess> {
  let envelope: unknown;
  try {
    envelope = await invoker.invoke('plugin:crystal-e2e-runtime|begin_held', {
      request,
    });
  } catch (reason: unknown) {
    throwParsedRejection(reason, 'perform', request.programId);
  }
  const value = unwrapInvokeEnvelope(envelope, 'perform', request.programId);
  return parseResolvedPerform(value, request.programId);
}

async function invokeRelease(
  invoker: NativeRuntimeInvoker,
): Promise<NativeReleaseSuccess> {
  let envelope: unknown;
  try {
    envelope = await invoker.invoke('plugin:crystal-e2e-runtime|release_all');
  } catch (reason: unknown) {
    throwParsedRejection(reason, 'release_all', null);
  }
  const value = unwrapInvokeEnvelope(envelope, 'release_all', null);
  return parseResolvedRelease(value);
}

async function invokeRuntimeIdentity(
  invoker: NativeRuntimeInvoker,
): Promise<NativeRuntimeIdentity> {
  const envelope = parseNativeRuntimeInvokeEnvelope(
    await invoker.invoke('plugin:crystal-e2e-runtime|runtime_identity'),
  );
  if (envelope.kind === NATIVE_RUNTIME_INVOKE_REJECTED) {
    throw envelope.reason;
  }
  return parseNativeRuntimeIdentity(envelope.value);
}

async function documentIdentity(
  invoker: NativeRuntimeInvoker,
): Promise<string> {
  const result = parseNativePageRuntimeResult(
    'document-identity',
    await invoker.executePage('document-identity'),
  );
  if (result.kind !== 'document-identity') {
    throw new Error('Native page runtime lost the document identity result');
  }
  return result.id;
}

async function waitForReloadedDocument(
  invoker: NativeRuntimeInvoker,
  previousId: string,
): Promise<void> {
  const timeoutMs = 10_000;
  const startedAt = Date.now();
  let lastFailure: unknown;
  do {
    try {
      const currentId = await documentIdentity(invoker);
      if (currentId !== previousId) return;
      lastFailure = new Error('document identity has not changed');
    } catch (error: unknown) {
      lastFailure = error;
    }
    if (Date.now() - startedAt >= timeoutMs) break;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
  } while (true);

  throw new Error(`Native WebView did not reload within ${timeoutMs}ms`, {
    cause: lastFailure,
  });
}

export class CrystalNativeRuntimeService implements Services.ServiceInstance {
  private capabilitiesPromise: Promise<NativePointerCapabilities> | undefined;
  private readonly serviceOptions: CrystalNativeRuntimeServiceOptions;
  private readonly activateApplication: NativeApplicationActivator;

  constructor(
    options: WebdriverIO.ServiceOption = {},
    _capabilities?: Capabilities.ResolvedTestrunnerCapabilities,
    _config?: Options.WebdriverIO,
    activateApplication: NativeApplicationActivator = activatePackagedApplication,
  ) {
    this.serviceOptions = parseServiceOptions(options);
    this.activateApplication = activateApplication;
  }

  async before(
    _capabilities:
      | Capabilities.RequestedStandaloneCapabilities
      | Capabilities.RequestedMultiRemoteCapabilities,
    _specs: string[],
    browser: NativeRuntimeServiceBrowser,
  ): Promise<void> {
    if (this.serviceOptions.applicationPath !== undefined) {
      await this.activateApplication(this.serviceOptions.applicationPath);
    }
    const invoker =
      this.serviceOptions.directEval === undefined
        ? createTauriInvoker(browser)
        : await createDirectEvalInvoker(this.serviceOptions.directEval);
    browser.addCommand(
      'crystalGetNativeRuntimeIdentity',
      async (): Promise<NativeRuntimeIdentity> =>
        await invokeRuntimeIdentity(invoker),
    );
    browser.addCommand('crystalActivateMainWindow', async (): Promise<void> => {
      const envelope = parseNativeRuntimeInvokeEnvelope(
        await invoker.invoke('plugin:crystal-e2e-runtime|activate_main_window'),
      );
      if (envelope.kind === NATIVE_RUNTIME_INVOKE_REJECTED)
        throw envelope.reason;
      if (envelope.value !== null)
        throw new Error(
          'Native window activation returned an invalid acknowledgement',
        );
    });
    browser.addCommand(
      'crystalReloadMainWebview',
      async (): Promise<NativeRuntimeAck> => {
        const previousDocumentId = await documentIdentity(invoker);
        parseNativePageRuntimeResult(
          'reload-main-webview',
          await invoker.executePage('reload-main-webview'),
        );
        await waitForReloadedDocument(invoker, previousDocumentId);
        return parseNativeRuntimeAck(
          {
            status: 'success',
            protocolVersion: 1,
            command: 'reload_main_webview',
          },
          'reload_main_webview',
        );
      },
    );
    browser.addCommand(
      'crystalActivateAccessibleControl',
      async (rawRequest: unknown): Promise<NativeRuntimeAck> => {
        const request =
          parseNativeAccessibleControlActivationRequest(rawRequest);
        const result = parseNativePageRuntimeResult(
          'activate-accessible-control',
          await invoker.executePage('activate-accessible-control', request),
        );
        if (
          result.kind !== 'accessible-control-activated' ||
          result.controlName !== request.controlName
        ) {
          throw new Error(
            'Native page runtime lost accessible control activation identity',
          );
        }
        return parseNativeRuntimeAck(
          {
            status: 'success',
            protocolVersion: 1,
            command: 'activate_accessible_control',
          },
          'activate_accessible_control',
        );
      },
    );
    browser.addCommand(
      'crystalCanvasPointerReceipt',
      async (rawRequest: unknown): Promise<CanvasPointerReceiptResult> => {
        const request = parseCanvasPointerReceiptRequest(rawRequest);
        const result = parseCanvasPointerReceiptResult(
          await invoker.executePage('canvas-pointer-receipt', request),
        );
        const expected =
          request.phase === 'begin'
            ? ['armed', 'skipped']
            : request.phase === 'wait'
              ? ['complete']
              : ['cancelled'];
        if (
          !expected.includes(result.status) ||
          (request.phase !== 'begin' && result.token !== request.token)
        )
          throw new Error(
            'Native canvas pointer receipt lost operation identity',
          );
        return result;
      },
    );
    browser.addCommand(
      'crystalSceneNodeLocalSize',
      async (value: unknown): Promise<SceneNodeSizeResult> => {
        const request = parseSceneNodeSizeRequest(value);
        const result = parseSceneNodeSizeResult(
          await invoker.executePage('scene-node-local-size', request),
        );
        if (result.nodeName !== request.nodeName)
          throw new Error('Native scene node size lost node identity');
        return result;
      },
    );
    browser.addCommand(
      'crystalObserveOnboardingState',
      async (): Promise<OnboardingState> =>
        parseOnboardingState(await invoker.executePage('onboarding-state')),
    );
    browser.addCommand(
      'crystalLayerWindow',
      async (value: unknown): Promise<LayerWindowResult> => {
        const request = parseLayerWindowRequest(value);
        const result = parseLayerWindowResult(
          await invoker.executePage('layer-window', request),
        );
        if (result.treeName !== request.treeName)
          throw new Error('Native layer window lost tree identity');
        return result;
      },
    );
    browser.addCommand(
      'crystalScrollAccessibleControlIntoView',
      async (rawRequest: unknown): Promise<NativeRuntimeAck> => {
        const request = parseNativeAccessibleControlScrollRequest(rawRequest);
        const result = parseNativePageRuntimeResult(
          'scroll-accessible-control-into-view',
          await invoker.executePage(
            'scroll-accessible-control-into-view',
            request,
          ),
        );
        if (
          result.kind !== 'accessible-control-scrolled' ||
          result.controlName !== request.controlName
        ) {
          throw new Error(
            'Native page runtime lost accessible control scroll identity',
          );
        }
        return parseNativeRuntimeAck(
          {
            status: 'success',
            protocolVersion: 1,
            command: 'scroll_accessible_control_into_view',
          },
          'scroll_accessible_control_into_view',
        );
      },
    );
    browser.addCommand(
      'crystalReadAccessibleControlValue',
      async (rawName: unknown): Promise<NativeAccessibleControlValue> => {
        const request = parseNativeAccessibleControlNameRequest({
          controlName: rawName,
        });
        const result = parseNativePageRuntimeResult(
          'read-accessible-control-value',
          await invoker.executePage('read-accessible-control-value', request),
        );
        if (
          result.kind !== 'accessible-control-value' ||
          result.controlName !== request.controlName
        ) {
          throw new Error(
            'Native page runtime lost accessible control value identity',
          );
        }
        return parseNativeAccessibleControlValue({
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: result.controlName,
          value: result.value,
        });
      },
    );
    browser.addCommand(
      'crystalGetSessionStorageItem',
      async (rawKey: unknown): Promise<NativeSessionStorageValue> => {
        const request = parseNativeSessionStorageKeyRequest({ key: rawKey });
        const result = parseNativePageRuntimeResult(
          'get-session-storage-item',
          await invoker.executePage('get-session-storage-item', request),
        );
        if (result.kind !== 'session-storage-value') {
          throw new Error('Native page runtime lost the storage value result');
        }
        return parseNativeSessionStorageValue({
          status: 'success',
          protocolVersion: 1,
          command: 'get_session_storage_item',
          key: result.key,
          value: result.value,
        });
      },
    );
    browser.addCommand(
      'crystalSetSessionStorageItem',
      async (rawKey: unknown, rawValue: unknown): Promise<NativeRuntimeAck> => {
        const request = parseNativeSessionStorageItemRequest({
          key: rawKey,
          value: rawValue,
        });
        parseNativePageRuntimeResult(
          'set-session-storage-item',
          await invoker.executePage('set-session-storage-item', request),
        );
        return parseNativeRuntimeAck(
          {
            status: 'success',
            protocolVersion: 1,
            command: 'set_session_storage_item',
          },
          'set_session_storage_item',
        );
      },
    );
    browser.addCommand(
      'crystalRemoveSessionStorageItem',
      async (rawKey: unknown): Promise<NativeRuntimeAck> => {
        const request = parseNativeSessionStorageKeyRequest({ key: rawKey });
        parseNativePageRuntimeResult(
          'remove-session-storage-item',
          await invoker.executePage('remove-session-storage-item', request),
        );
        return parseNativeRuntimeAck(
          {
            status: 'success',
            protocolVersion: 1,
            command: 'remove_session_storage_item',
          },
          'remove_session_storage_item',
        );
      },
    );
    browser.addCommand(
      'crystalEnableSessionStorageFaults',
      async (rawRequest: unknown): Promise<NativeSessionStorageFaults> => {
        const request = parseNativeSessionStorageFaultRequest(rawRequest);
        const result = parseNativePageRuntimeResult(
          'enable-session-storage-faults',
          await invoker.executePage('enable-session-storage-faults', request),
        );
        if (result.kind !== 'session-storage-faults') {
          throw new Error('Native page runtime lost the storage fault result');
        }
        return parseNativeSessionStorageFaults({
          status: 'success',
          protocolVersion: 1,
          command: 'enable_session_storage_faults',
          read: result.read,
          write: result.write,
        });
      },
    );
    browser.addCommand(
      'crystalRestoreSessionStorageFaults',
      async (): Promise<NativeSessionStorageFaults> => {
        const result = parseNativePageRuntimeResult(
          'restore-session-storage-faults',
          await invoker.executePage('restore-session-storage-faults'),
        );
        if (result.kind !== 'session-storage-faults') {
          throw new Error('Native page runtime lost the storage fault result');
        }
        return parseNativeSessionStorageFaults({
          status: 'success',
          protocolVersion: 1,
          command: 'restore_session_storage_faults',
          read: result.read,
          write: result.write,
        });
      },
    );
    browser.addCommand(
      'crystalSampleRendererPixel',
      async (rawX: unknown, rawY: unknown): Promise<NativeRendererPixel> => {
        const x = nativePixelCoordinate(rawX, 'x');
        const y = nativePixelCoordinate(rawY, 'y');
        const envelope = parseNativeRuntimeInvokeEnvelope(
          await invoker.invoke('sample_pixels', { x, y, w: 1, h: 1 }),
        );
        if (envelope.kind === NATIVE_RUNTIME_INVOKE_REJECTED) {
          throw envelope.reason;
        }
        return nativeRendererPixel(envelope.value);
      },
    );
    browser.addCommand(
      'crystalBeginNativePointer',
      async (request: unknown): Promise<NativePerformSuccess> =>
        await this.begin(invoker, request),
    );
    browser.addCommand(
      'crystalPerformNativePointer',
      async (request: unknown): Promise<NativePerformSuccess> =>
        await this.perform(invoker, request),
    );
    browser.addCommand(
      'crystalReleaseNativePointer',
      async (): Promise<NativeReleaseSuccess> => await this.release(invoker),
    );
  }

  private async negotiateCapabilities(
    invoker: NativeRuntimeInvoker,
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
    invoker: NativeRuntimeInvoker,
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
      throwNativePointerFailure(attempt, error);
    }

    if (result === undefined) {
      throw new Error('Native pointer perform completed without a result');
    }
    return result;
  }

  private async begin(
    invoker: NativeRuntimeInvoker,
    rawRequest: unknown,
  ): Promise<NativePerformSuccess> {
    const request = parseNativeHeldPointerProgramRequest(rawRequest);
    await this.negotiateCapabilities(invoker);

    try {
      return await invokeBeginHeld(invoker, request);
    } catch (performFailure: unknown) {
      const attempt = createInputReleaseFailureAttempt();
      try {
        await performAndReleaseInputActions(
          async () => {
            throw performFailure;
          },
          async () => {
            await invokeRelease(invoker);
          },
          attempt,
        );
      } catch (error: unknown) {
        throwNativePointerFailure(attempt, error);
      }
      throw new Error('Native held pointer cleanup unexpectedly recovered');
    }
  }

  private async release(
    invoker: NativeRuntimeInvoker,
  ): Promise<NativeReleaseSuccess> {
    await this.negotiateCapabilities(invoker);
    return await invokeRelease(invoker);
  }
}
