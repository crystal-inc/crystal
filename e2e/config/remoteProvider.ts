/**
 * Remote farm (BrowserStack / Sauce Labs / LambdaTest / self-hosted Selenium
 * Grid / an Appium cloud) session configuration — SESSION ONLY.
 *
 * This module maps environment credentials + provider capabilities + tunnel
 * settings + an uploaded-artifact URL into the WDIO CONNECTION fields a target
 * config spreads onto itself. It imports NO provider SDK: a farm is reached
 * purely through the standard WebDriver connection (protocol/hostname/port/path
 * /user/key) plus capability keys, so editor specs and the shared harness never
 * learn a provider exists. Local and farm runs share the exact same suites,
 * harness, and specs — only the session differs.
 *
 * A remote run is OPT-IN. Absence of `GLAZE_REMOTE_PROVIDER` is the LOCAL path:
 * `resolveRemoteSession` returns `null`, every local command runs unchanged and
 * free. Only once a remote run is explicitly requested does a missing required
 * credential fail — and it fails NAMING the exact variable.
 *
 * Composition (a farm config, kept out of this task's scope, would do):
 *
 * ```ts
 * const remote = resolveRemoteSession();
 * export const config = {
 *   ...createWdioConfig(target),
 *   ...(remote?.connection ?? {}),          // hub connection, or local
 *   capabilities: [{ ...localCaps, ...(remote?.capabilities ?? {}) }],
 * };
 * ```
 */

/** Env vars this module reads. Kept explicit so the contract is greppable. */
const ENV = {
  provider: "GLAZE_REMOTE_PROVIDER",
  user: "GLAZE_REMOTE_USER",
  key: "GLAZE_REMOTE_KEY",
  host: "GLAZE_REMOTE_HOST",
  port: "GLAZE_REMOTE_PORT",
  protocol: "GLAZE_REMOTE_PROTOCOL",
  path: "GLAZE_REMOTE_PATH",
  tunnel: "GLAZE_REMOTE_TUNNEL",
  build: "GLAZE_REMOTE_BUILD",
  appUrl: "GLAZE_REMOTE_APP_URL",
  capabilities: "GLAZE_REMOTE_CAPABILITIES",
} as const;

const DEFAULT_PROTOCOL = "https";
const DEFAULT_PORT = 443;
const DEFAULT_PATH = "/wd/hub";

export type RemoteEnv = Readonly<Record<string, string | undefined>>;

/** The standard WebDriver connection fields for a remote hub. */
export interface RemoteConnection {
  readonly protocol: string;
  readonly hostname: string;
  readonly port: number;
  readonly path: string;
  readonly user: string;
  readonly key: string;
}

export interface RemoteSession {
  /** The provider name, purely for logging/build metadata — never an SDK. */
  readonly provider: string;
  readonly connection: RemoteConnection;
  /** Provider capability patch merged onto the target's own capabilities. */
  readonly capabilities: Readonly<Record<string, unknown>>;
  /**
   * Uploaded app-artifact URL (mobile). When present it OVERRIDES a local app
   * path — a farm runs the uploaded build, so no local artifact is required.
   */
  readonly appOverride: string | undefined;
}

function readOptional(env: RemoteEnv, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value.trim().length === 0 ? undefined : value;
}

function readRequired(env: RemoteEnv, name: string, provider: string): string {
  const value = readOptional(env, name);
  if (value === undefined) {
    throw new Error(
      `${name} must be set for a remote run on ${JSON.stringify(provider)}; it is ${env[name] === undefined ? "missing" : "empty"}`,
    );
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

/**
 * Whether a remote run has been explicitly requested (i.e. a provider is named).
 * When `false`, every local command stays local — no credentials, no cost.
 */
export function remoteRunRequested(env: RemoteEnv = process.env): boolean {
  return readOptional(env, ENV.provider) !== undefined;
}

/**
 * Map the environment into a remote WDIO session, or `null` for a local run.
 *
 * - No provider named → `null` (local, unchanged, free).
 * - Provider named but a required credential missing → throws NAMING the var.
 * - Fully configured → a session config carrying the hub connection, a merged
 *   capability patch (provider options + tunnel/build + any operator-supplied
 *   `GLAZE_REMOTE_CAPABILITIES` JSON), and an optional uploaded-app override.
 */
export function resolveRemoteSession(
  env: RemoteEnv = process.env,
): RemoteSession | null {
  if (!remoteRunRequested(env)) return null;

  const provider = readRequired(env, ENV.provider, "unknown");
  const user = readRequired(env, ENV.user, provider);
  const key = readRequired(env, ENV.key, provider);
  const hostname = readRequired(env, ENV.host, provider);

  const rawPort = readOptional(env, ENV.port);
  const port = rawPort === undefined ? DEFAULT_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(
      `${ENV.port} must be a positive integer when set; received ${JSON.stringify(rawPort)}`,
    );
  }

  const connection: RemoteConnection = {
    protocol: readOptional(env, ENV.protocol) ?? DEFAULT_PROTOCOL,
    hostname,
    port,
    path: readOptional(env, ENV.path) ?? DEFAULT_PATH,
    user,
    key,
  };

  const capabilities: Record<string, unknown> = {};
  const rawCapabilities = readOptional(env, ENV.capabilities);
  if (rawCapabilities !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawCapabilities);
    } catch {
      throw new Error(`${ENV.capabilities} must be valid JSON when set`);
    }
    if (!isPlainObject(parsed)) {
      throw new Error(
        `${ENV.capabilities} must be a JSON object of capability keys when set`,
      );
    }
    Object.assign(capabilities, parsed);
  }

  // Neutral options bucket — build/tunnel folded in without embedding any
  // vendor-specific capability key (operators map their provider's shape via
  // GLAZE_REMOTE_CAPABILITIES). Provider-specific mapping stays out of here.
  const remoteOptions: Record<string, unknown> = {};
  const build = readOptional(env, ENV.build);
  if (build !== undefined) remoteOptions.build = build;
  const tunnel = readOptional(env, ENV.tunnel);
  if (tunnel !== undefined) remoteOptions.tunnelIdentifier = tunnel;
  if (Object.keys(remoteOptions).length > 0) {
    capabilities["glaze:remoteOptions"] = remoteOptions;
  }

  return {
    provider,
    connection,
    capabilities,
    appOverride: readOptional(env, ENV.appUrl),
  };
}
