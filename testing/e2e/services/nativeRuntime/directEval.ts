import {
  directEvalPageRuntimeScript,
  type NativePageRuntimeOperation,
} from './pageRuntime.ts';

export const MAC2_NATIVE_RUNTIME_PORT = 4445;

const STATUS_PATH = '/status';
const DIRECT_EVAL_PATH = '/wdio/eval';
const DEFAULT_COMMAND_TIMEOUT_MS = 30_000;
const DEFAULT_READINESS_TIMEOUT_MS = 10_000;
const DEFAULT_POLL_INTERVAL_MS = 50;

type Fetcher = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface NativeRuntimeDirectEvalClientOptions {
  readonly baseUrl: string;
  readonly fetcher?: Fetcher;
  readonly commandTimeoutMs?: number;
  readonly readinessTimeoutMs?: number;
  readonly pollIntervalMs?: number;
}

type UnknownRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizedBaseUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(
      `Native E2E runtime side-channel requires an HTTP(S) URL; received ${JSON.stringify(value)}`,
    );
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error(
      `Native E2E runtime side-channel base URL cannot contain a path, query, or fragment; received ${JSON.stringify(value)}`,
    );
  }
  return url.origin;
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`);
  }
  return value;
}

async function responseJson(
  response: Response,
  operation: string,
): Promise<unknown> {
  let value: unknown;
  try {
    value = await response.json();
  } catch (error: unknown) {
    throw new Error(
      `Native E2E runtime side-channel ${operation} returned invalid JSON`,
      { cause: error },
    );
  }
  if (!response.ok) {
    const detail =
      isRecord(value) && typeof value.error === 'string'
        ? value.error
        : `${response.status} ${response.statusText}`;
    throw new Error(
      `Native E2E runtime side-channel ${operation} failed: ${detail}`,
    );
  }
  return value;
}

function isReadyStatus(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.value)) return false;
  return value.value.ready === true;
}

function directEvalResult(value: unknown): unknown {
  if (!isRecord(value)) {
    throw new Error(
      'Native E2E runtime side-channel direct-eval returned an invalid response',
    );
  }
  if (typeof value.error === 'string') {
    throw new Error(
      `Native E2E runtime side-channel direct-eval failed: ${value.error}`,
    );
  }
  if (value.undef === true) return undefined;
  if (!Object.hasOwn(value, 'value')) {
    throw new Error(
      'Native E2E runtime side-channel direct-eval response is missing value',
    );
  }
  return value.value;
}

function invocationScript(
  command: string,
  payload: unknown,
  resolvedKind: string,
  rejectedKind: string,
): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64',
  );
  return `
var __cb = arguments[arguments.length - 1];
(async () => {
  try {
    const __payload = JSON.parse(atob(${JSON.stringify(encodedPayload)}));
    try {
      const __value = await window.__TAURI__.core.invoke(${JSON.stringify(command)}, __payload);
      __cb({ ok: true, value: { kind: ${JSON.stringify(resolvedKind)}, value: __value }, undef: false });
    } catch (__reason) {
      __cb({ ok: true, value: { kind: ${JSON.stringify(rejectedKind)}, reason: __reason }, undef: false });
    }
  } catch (__error) {
    __cb({ ok: false, error: (__error && __error.message) || String(__error) });
  }
})();
`;
}

function wait(durationMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, durationMs);
  });
}

export function mac2NativeRuntimeBaseUrl(): string {
  return `http://127.0.0.1:${MAC2_NATIVE_RUNTIME_PORT}`;
}

export class NativeRuntimeDirectEvalClient {
  private readonly baseUrl: string;
  private readonly fetcher: Fetcher;
  private readonly commandTimeoutMs: number;
  private readonly readinessTimeoutMs: number;
  private readonly pollIntervalMs: number;

  constructor(options: NativeRuntimeDirectEvalClientOptions) {
    this.baseUrl = normalizedBaseUrl(options.baseUrl);
    this.fetcher = options.fetcher ?? fetch;
    this.commandTimeoutMs = positiveInteger(
      options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
      'Native runtime command timeout',
    );
    this.readinessTimeoutMs = positiveInteger(
      options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS,
      'Native runtime readiness timeout',
    );
    this.pollIntervalMs = positiveInteger(
      options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
      'Native runtime poll interval',
    );
  }

  async waitUntilReady(): Promise<void> {
    const startedAt = Date.now();
    let lastFailure: unknown;
    do {
      try {
        const response = await this.fetcher(`${this.baseUrl}${STATUS_PATH}`, {
          signal: AbortSignal.timeout(Math.max(1, this.readinessTimeoutMs)),
        });
        const value = await responseJson(response, 'readiness check');
        if (isReadyStatus(value)) return;
        lastFailure = new Error('server reported ready=false');
      } catch (error: unknown) {
        lastFailure = error;
      }
      if (Date.now() - startedAt >= this.readinessTimeoutMs) break;
      await wait(this.pollIntervalMs);
    } while (true);

    const detail =
      lastFailure instanceof Error ? lastFailure.message : String(lastFailure);
    throw new Error(
      `Native E2E runtime side-channel at ${this.baseUrl} was not ready within ${this.readinessTimeoutMs}ms: ${detail}`,
      { cause: lastFailure },
    );
  }

  async invoke(
    command: string,
    payload: unknown,
    resolvedKind: string,
    rejectedKind: string,
  ): Promise<unknown> {
    const response = await this.fetcher(`${this.baseUrl}${DIRECT_EVAL_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        script: invocationScript(command, payload, resolvedKind, rejectedKind),
        timeout_ms: this.commandTimeoutMs,
      }),
      signal: AbortSignal.timeout(this.commandTimeoutMs + 5_000),
    });
    return directEvalResult(await responseJson(response, 'direct-eval'));
  }

  async executePage(
    operation: NativePageRuntimeOperation,
    payload: unknown = {},
  ): Promise<unknown> {
    const response = await this.fetcher(`${this.baseUrl}${DIRECT_EVAL_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        script: directEvalPageRuntimeScript(operation, payload),
        timeout_ms: this.commandTimeoutMs,
      }),
      signal: AbortSignal.timeout(this.commandTimeoutMs + 5_000),
    });
    return directEvalResult(
      await responseJson(response, `page operation ${operation}`),
    );
  }
}
