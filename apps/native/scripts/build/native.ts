import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  resolve,
} from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { buildInvocation, desktopTarget } from './desktop.ts';
import { prepareDesktopLocalAi, privateServerDirectory } from './localAi.ts';
import { prepareLocalMcp } from './localMcp.ts';
import { resolveE2EApiServer } from '../../../../scripts/e2e-api.ts';
import { symbolConfig } from '../../../../scripts/analytics-symbols.ts';
import {
  currentDevStack,
  nativeDevAuthScheme,
  nativeDevIdentifier,
  type DevStack,
} from '../../../../scripts/dev-stack.ts';
import {
  createNativeDevHtml,
  waitForNativeDevServer,
} from '../dev/devFrontend.ts';

import {
  runReleaseStep,
  type ReleasePhase,
  type ReleaseProgressReporter,
} from '../release/releaseProgress.ts';
import { previewApp } from '../release/releaseArtifacts.ts';
import { appIdentityPlist, plistStringValue } from './macos/plist.ts';
import {
  KEYCHAIN_FREE_DEV_SIGNING,
  signMacosApp,
  type MacosAppSigning,
} from './macosSigning.ts';
import {
  resolveCredentialSigning,
  type ProvisionedMacosAppSigning,
} from './credentialSigning.ts';
import {
  writeProviderCatalog,
  type ProviderCatalogDeps,
} from './providers/catalog.ts';

const CANONICAL_IDENTIFIER_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/u;

/**
 * Node's own heap limit is about 2 GB on a machine with less than 15 GB of memory, such as the
 * macOS release runners, and type-checking the frontend needs more. A finite limit still stops
 * a runaway check early. A limit already in NODE_OPTIONS comes last, so it wins.
 */
function frontendNodeOptions(
  env: Readonly<Record<string, string | undefined>>,
): string {
  return ['--max-old-space-size=4096', env.NODE_OPTIONS]
    .filter(Boolean)
    .join(' ');
}

export interface NativeWorktreeProfile {
  readonly workspaceDigest: string;
  readonly identifier: string;
  readonly authScheme: string;
  readonly configOverlay: {
    readonly identifier: string;
  };
}

interface NativeWorktreeProfileDeps {
  readonly realpath?: (path: string) => string;
}

/** The dev app's identity follows the dev-stack slot, so two stacks never share an app. */
export interface NativeDevProfile {
  readonly slot: number;
  readonly identifier: string;
  readonly authScheme: string;
  readonly appName: string;
}

export type NativeLifecycleMode = 'dev' | 'e2e' | 'release';

export function parseNativeLifecycleMode(
  args: readonly string[],
): NativeLifecycleMode {
  const invalidMode = () =>
    new Error('Expected exactly one native mode: dev, e2e, or release');
  if (args.length !== 1) throw invalidMode();
  switch (args[0]) {
    case 'dev':
    case 'e2e':
    case 'release':
      return args[0];
    default:
      throw invalidMode();
  }
}

export interface NativeProcessStep {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly onStdoutLine?: (line: string) => void;
}

interface NativeLifecycleDeps
  extends NativeWorktreeProfileDeps, ProviderCatalogDeps {
  readonly repoRoot: string;
  readonly reportProgress?: ReleaseProgressReporter;
  readonly tmpDirectory?: string;
  readonly remove?: (path: string) => void;
  readonly makeDirectory?: (path: string) => void;
  readonly copy?: (source: string, destination: string) => void;
  readonly exists?: (path: string) => boolean;
  readonly rename?: (source: string, destination: string) => void;
  readonly uniqueId?: () => string;
  readonly signingIdentities?: () => string;
  readonly credentialSigning?: (
    identifier: string,
    signing?: MacosAppSigning,
  ) => ProvisionedMacosAppSigning;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly release?: Readonly<{
    version: string;
    bundleVersion?: string;
    variant?: 'preview';
    outputDirectory: string;
    signing?: MacosAppSigning;
  }>;
  readonly worktreeLabel?: () => string;
  readonly waitForDevServer?: (origin: string) => Promise<void>;
  readonly run: (step: NativeProcessStep) => Promise<void>;
}

interface NativeE2EArtifactDeps extends NativeWorktreeProfileDeps {
  readonly readFile?: (path: string) => string;
  readonly tmpDirectory?: string;
}

export interface NativeE2EArtifact {
  readonly profile: NativeWorktreeProfile;
  readonly sourceBundlePath: string;
  readonly appBundlePath: string;
}

export interface NativeE2EArtifactValidationDeps {
  readonly readFile?: (path: string) => string;
}

function requireCanonicalIdentifier(identifier: unknown): string {
  if (
    typeof identifier !== 'string' ||
    !CANONICAL_IDENTIFIER_PATTERN.test(identifier)
  ) {
    throw new Error(
      'Native Tauri config requires a valid canonical bundle identifier',
    );
  }
  return identifier;
}

export function createNativeWorktreeProfile(
  workspaceRoot: string,
  canonicalIdentifier: string,
  deps: Readonly<NativeWorktreeProfileDeps> = {},
): NativeWorktreeProfile {
  const validatedCanonicalIdentifier =
    requireCanonicalIdentifier(canonicalIdentifier);
  const normalizedRoot = (deps.realpath ?? realpathSync.native)(
    resolve(workspaceRoot),
  );
  const workspaceDigest = createHash('sha256')
    .update(normalizedRoot)
    .digest('hex')
    .slice(0, 12);
  const identifier = `${validatedCanonicalIdentifier}.dev.w${workspaceDigest}`;

  return {
    workspaceDigest,
    identifier,
    authScheme: `crystal-auth-dev-${workspaceDigest}`,
    configOverlay: { identifier },
  };
}

export function createNativeDevProfile(
  stack: DevStack,
  canonicalIdentifier: string,
): NativeDevProfile {
  return {
    slot: stack.slot,
    identifier: nativeDevIdentifier(
      stack,
      requireCanonicalIdentifier(canonicalIdentifier),
    ),
    authScheme: stack.nativeAuthScheme,
    appName: stack.nativeAppName,
  };
}

/**
 * Staged HTML directory for a desktop (Windows/Linux) development app, relative
 * to `apps/native/src-tauri`. Tauri embeds it and serves the document from the
 * packaged origin while Vite serves the modules. Keep it under the ignored
 * target tree and give Tauri a relative path: it parses an absolute Windows
 * path as a URL.
 */
export function desktopDevFrontendDist(slot: number): string {
  return ['target', 'crystal-dev-app-bundles', `s${slot}`, 'frontend'].join(
    '/',
  );
}

/** Tauri overlay shared by desktop development builds. */
export function desktopDevTauriConfig(
  devConfig: Readonly<Record<string, unknown>>,
  mainBinaryName: string,
  frontendDist: string,
  resources: Readonly<Record<string, string>>,
): Record<string, unknown> {
  return {
    ...devConfig,
    // Like the macOS app, the executable carries the slot name so a process
    // list tells slots apart and two slots do not lock each other's binary.
    mainBinaryName,
    build: { devUrl: null, frontendDist },
    bundle: { resources },
  };
}

/** Build the unbundled debug executable that loads the staged development HTML. */
export function desktopDevBuildArgs(
  devFeatures: readonly string[],
  config: unknown,
  cargoBuildTarget?: string,
): string[] {
  return [
    'tauri',
    'build',
    '--debug',
    '--no-bundle',
    '--no-sign',
    ...(cargoBuildTarget ? ['--target', cargoBuildTarget] : []),
    ...devFeatures,
    '--config',
    JSON.stringify(config),
    '--',
    '--message-format=json-render-diagnostics',
  ];
}

/** Tauri renames Cargo's Crystal binary in place to the slot's mainBinaryName. */
function desktopDevBinaryPath(
  line: string,
  appName: string,
): string | undefined {
  let artifact: {
    reason?: unknown;
    target?: { name?: unknown };
    executable?: unknown;
  } | null;
  try {
    artifact = JSON.parse(line);
  } catch {
    return undefined;
  }
  const executable = artifact?.executable;
  if (
    artifact?.reason !== 'compiler-artifact' ||
    artifact.target?.name !== 'Crystal' ||
    typeof executable !== 'string' ||
    !isAbsolute(executable)
  ) {
    return undefined;
  }
  return join(dirname(executable), `${appName}${extname(executable)}`);
}

interface NativeTauriConfig {
  readonly identifier?: unknown;
  readonly app?: { readonly windows?: readonly Record<string, unknown>[] };
}

function readNativeTauriConfig(
  repoRoot: string,
  readFile: (path: string) => string,
): NativeTauriConfig {
  return JSON.parse(
    readFile(join(repoRoot, 'apps', 'native', 'src-tauri', 'tauri.conf.json')),
  ) as NativeTauriConfig;
}

function canonicalNativeIdentifier(
  repoRoot: string,
  readFile: (path: string) => string,
): string {
  return requireCanonicalIdentifier(
    readNativeTauriConfig(repoRoot, readFile).identifier,
  );
}

function gitWorktreeLabel(repoRoot: string): string {
  try {
    const branch = execFileSync(
      'git',
      ['-C', repoRoot, 'rev-parse', '--abbrev-ref', 'HEAD'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    if (branch !== '' && branch !== 'HEAD') return branch;
  } catch {
    // Not a git checkout; the folder name still tells worktrees apart.
  }
  return basename(repoRoot);
}

export function resolveNativeE2EArtifact(
  workspaceRoot: string,
  deps: Readonly<NativeE2EArtifactDeps> = {},
): NativeE2EArtifact {
  const repoRoot = resolve(workspaceRoot);
  const profile = createNativeWorktreeProfile(
    repoRoot,
    canonicalNativeIdentifier(
      repoRoot,
      deps.readFile ?? ((path) => readFileSync(path, 'utf8')),
    ),
    deps,
  );

  return {
    profile,
    sourceBundlePath: join(
      repoRoot,
      'apps',
      'native',
      'src-tauri',
      'target',
      'release',
      'bundle',
      'macos',
      'Crystal.app',
    ),
    appBundlePath: join(
      resolve(deps.tmpDirectory ?? tmpdir(), 'crystal-e2e-app-bundles'),
      profile.workspaceDigest,
      'Crystal.app',
    ),
  };
}

export function assertNativeE2EArtifact(
  artifact: Readonly<NativeE2EArtifact>,
  deps: Readonly<NativeE2EArtifactValidationDeps> = {},
): void {
  const infoPlistPath = join(artifact.appBundlePath, 'Contents', 'Info.plist');
  let plist: string;
  try {
    plist = (deps.readFile ?? ((path) => readFileSync(path, 'utf8')))(
      infoPlistPath,
    );
  } catch {
    throw new Error(
      `Native E2E bundle cannot be verified; rebuild with pnpm e2e:build:macos (${infoPlistPath})`,
    );
  }
  if (
    plistStringValue(plist, 'CFBundleIdentifier') !==
    artifact.profile.identifier
  ) {
    throw new Error(
      `Native E2E bundle is stale or belongs to another worktree; rebuild with pnpm e2e:build:macos (${infoPlistPath})`,
    );
  }
}

export async function runNativeLifecycle(
  mode: NativeLifecycleMode,
  deps: Readonly<NativeLifecycleDeps>,
): Promise<void> {
  const reportProgress = deps.reportProgress ?? console.log;
  const runBuildStep = (phase: ReleasePhase, step: NativeProcessStep) =>
    mode === 'release'
      ? runReleaseStep(phase, () => deps.run(step), reportProgress)
      : deps.run(step);
  const repoRoot = resolve(deps.repoRoot);
  const nativeRoot = join(repoRoot, 'apps', 'native');
  const tauriRoot = join(nativeRoot, 'src-tauri');
  const readFile = deps.readFile ?? ((path) => readFileSync(path, 'utf8'));
  const remove =
    deps.remove ?? ((path) => rmSync(path, { force: true, recursive: true }));
  const makeDirectory =
    deps.makeDirectory ?? ((path) => mkdirSync(path, { recursive: true }));
  const copy =
    deps.copy ??
    ((source, destination) => cpSync(source, destination, { recursive: true }));
  const exists = deps.exists ?? existsSync;
  const rename = deps.rename ?? renameSync;
  const writeFile = deps.writeFile ?? writeFileSync;
  const credentialSigning = (identifier: string, signing?: MacosAppSigning) =>
    deps.credentialSigning?.(identifier, signing) ??
    resolveCredentialSigning({
      identifier,
      signing,
      env: deps.env ?? process.env,
      identities: deps.signingIdentities,
    });
  const publishSignedArtifact = async (
    sourceBundlePath: string,
    appBundlePath: string,
    signing: ProvisionedMacosAppSigning,
  ): Promise<void> => {
    const copyApp = () => {
      remove(appBundlePath);
      makeDirectory(dirname(appBundlePath));
      copy(sourceBundlePath, appBundlePath);
      if (mode === 'release') {
        writeProviderCatalog(appBundlePath, deps.release?.version, deps);
      }
    };
    if (mode === 'release') {
      await runReleaseStep('copy-app', copyApp, reportProgress);
    } else {
      copyApp();
    }
    await signMacosApp({
      app: appBundlePath,
      repoRoot,
      run: deps.run,
      signing,
      reportProgress: mode === 'release' ? reportProgress : undefined,
    });
  };
  const prepareFrontend = (): Promise<void> =>
    runBuildStep('wasm', {
      command: 'pnpm',
      args: ['prepare:wasm'],
      cwd: nativeRoot,
    });
  const buildMcp = () =>
    runBuildStep('mcp', {
      command: 'pnpm',
      args: ['--filter', '@crystal/mcp', 'build'],
      cwd: repoRoot,
    });
  const privateServer = privateServerDirectory(repoRoot);
  const buildExecutor = () =>
    runBuildStep('local-ai-server', {
      command: 'pnpm',
      args: ['--dir', privateServer, 'run', 'build:local-ai'],
      cwd: repoRoot,
    });
  const prepareDesktopHelpers = async () => {
    const env = deps.env ?? process.env;
    const includeExecutor = env.CRYSTAL_BUNDLE_LOCAL_AI === '1';
    if (includeExecutor && !exists(join(privateServer, 'package.json')))
      throw new Error(
        'CRYSTAL_BUNDLE_LOCAL_AI=1 requires the private crystal-server checkout.',
      );
    await buildMcp();
    const mcp = await prepareLocalMcp(repoRoot);
    // Always replace an inherited digest. A public build must ignore any
    // helper files left in the resource directory by a private dev build.
    if (!includeExecutor)
      return {
        resources: mcp.resources,
        env: { ...mcp.env, CRYSTAL_LOCAL_AI_MANIFEST_SHA256: '' },
      };
    await buildExecutor();
    const ai = await prepareDesktopLocalAi(repoRoot, env);
    return {
      resources: { ...mcp.resources, ...ai.resources },
      env: { ...mcp.env, ...ai.env },
    };
  };
  const prepareLocalAi = async (): Promise<void> => {
    await buildMcp();
    await buildExecutor();
    await runBuildStep('local-ai-resources', {
      command: 'pnpm',
      args: [
        'prepare:local-ai',
        ...(deps.release?.variant === 'preview'
          ? ['darwin', process.arch, 'preview']
          : []),
      ],
      cwd: nativeRoot,
    });
  };
  // Every bundle carries the third-party notices of what it distributes; the Tauri config
  // maps the generated file into Contents/Resources, so it must exist before any build.
  const prepareThirdPartyLicenses = (): Promise<void> =>
    runBuildStep('third-party-licenses', {
      command: 'pnpm',
      args: ['prepare:third-party-licenses'],
      cwd: nativeRoot,
    });

  const target = desktopTarget();
  if (target && mode === 'release') {
    // These platforms use the native Tauri bundle types and system credentials.
    // The Mac distribution pipeline owns its private helpers and signing.
    if (deps.release) {
      throw new Error('The macOS distribution pipeline requires a macOS host.');
    }
    const hosted = parseEnv(readFile(join(nativeRoot, 'hosted.env')));
    const env = deps.env ?? process.env;
    const api = new URL(env.VITE_API_URL ?? hosted.VITE_API_URL ?? '');
    if (
      api.protocol !== 'https:' ||
      api.username ||
      api.password ||
      api.search ||
      api.hash
    ) {
      throw new Error(
        'A desktop release requires an HTTPS API URL without credentials, query or fragment.',
      );
    }
    const apiUrl = api.href.replace(/\/$/u, '');
    await prepareFrontend();
    const helpers = await prepareDesktopHelpers();
    await prepareThirdPartyLicenses();
    await runBuildStep('frontend', {
      command: 'pnpm',
      args: ['build:frontend'],
      cwd: nativeRoot,
      env: {
        NODE_OPTIONS: frontendNodeOptions(env),
        NODE_ENV: 'production',
        VITE_API_URL: apiUrl,
        VITE_LOCAL_DOCUMENT_CONNECTION:
          hosted.VITE_LOCAL_DOCUMENT_CONNECTION ?? 'true',
        VITE_NATIVE_AUTH_SCHEME:
          hosted.VITE_NATIVE_AUTH_SCHEME ?? 'crystal-auth',
        VITE_DEV_ACCOUNT: 'false',
        VITE_E2E: 'false',
      },
    });
    await runBuildStep('native-app', {
      command: 'cargo',
      cwd: tauriRoot,
      env: {
        ...helpers.env,
        VITE_API_URL: apiUrl,
        CRYSTAL_LOCAL_LIBRARY_API_URL: apiUrl,
        CRYSTAL_SIGNED_UPDATES: env.TAURI_SIGNING_PRIVATE_KEY ? '1' : '0',
      },
      args: [
        'tauri',
        'build',
        '--ci',
        '--target',
        target,
        '--config',
        JSON.stringify({
          build: { devUrl: null },
          bundle: {
            createUpdaterArtifacts: Boolean(env.TAURI_SIGNING_PRIVATE_KEY),
            resources: {
              ...helpers.resources,
              'resources/THIRD_PARTY_LICENSES': 'THIRD_PARTY_LICENSES',
            },
          },
        }),
        '--',
        '--locked',
      ],
    });
    return;
  }
  if (target && mode === 'e2e') {
    throw new Error(
      'The signed macOS E2E bundle is unavailable on this desktop host.',
    );
  }

  if (mode === 'release') {
    const preview = deps.release?.variant === 'preview';
    const identifier = preview
      ? previewApp.identifier
      : canonicalNativeIdentifier(repoRoot, readFile);
    const appName = preview ? previewApp.productName : 'Crystal';
    const releaseBundlePath = join(
      tauriRoot,
      'target',
      'release',
      'bundle',
      'macos',
      `${appName}.app`,
    );
    const outputDirectory = deps.release
      ? resolve(deps.release.outputDirectory)
      : join(
          resolve(deps.tmpDirectory ?? tmpdir(), 'crystal-release-app-bundles'),
          createNativeWorktreeProfile(repoRoot, identifier, deps)
            .workspaceDigest,
        );
    const appBundlePath = join(outputDirectory, `${appName}.app`);
    const signing = credentialSigning(identifier, deps.release?.signing);
    const infoPlist = join(outputDirectory, 'Info.plist');
    if (preview) {
      writeFile(infoPlist, appIdentityPlist(appName, previewApp.authScheme));
    }
    // An explicit VITE_API_URL (a real release) passes through untouched;
    // a local release build talks to the local dev stack.
    const env = deps.env ?? process.env;
    const symbols = symbolConfig(env);
    await prepareFrontend();
    await prepareLocalAi();
    await prepareThirdPartyLicenses();
    await runBuildStep('frontend', {
      command: 'pnpm',
      args: ['build:frontend'],
      cwd: nativeRoot,
      env: {
        NODE_OPTIONS: frontendNodeOptions(env),
        ...(preview
          ? {
              VITE_NATIVE_AUTH_SCHEME: previewApp.authScheme,
              VITE_CRYSTAL_PREVIEW: 'true',
            }
          : {}),
        ...(env.VITE_API_URL === undefined
          ? {
              VITE_API_URL: currentDevStack(env).apiOrigin,
              VITE_PUBLIC_APP_URL:
                env.VITE_PUBLIC_APP_URL ?? currentDevStack(env).webOrigin,
            }
          : {}),
      },
    });
    remove(releaseBundlePath);
    await runBuildStep('native-app', {
      command: 'cargo',
      env: {
        ...(preview ? { CRYSTAL_SIGNED_UPDATES: '0' } : {}),
        CRYSTAL_LOCAL_LIBRARY_API_URL:
          (deps.env ?? process.env).VITE_API_URL ??
          currentDevStack(deps.env ?? process.env).apiOrigin,
      },
      args: [
        'tauri',
        'build',
        '--no-sign',
        ...(deps.release
          ? [
              '--ci',
              ...(preview ? ['--features', 'release-preview'] : []),
              '--config',
              JSON.stringify({
                version: deps.release.version,
                ...(preview
                  ? {
                      identifier,
                      productName: appName,
                      plugins: {
                        'deep-link': {
                          desktop: { schemes: [previewApp.authScheme] },
                        },
                        updater: null,
                      },
                      bundle: {
                        createUpdaterArtifacts: false,
                        macOS: { infoPlist },
                      },
                    }
                  : deps.release.bundleVersion
                    ? {
                        bundle: {
                          macOS: { bundleVersion: deps.release.bundleVersion },
                        },
                      }
                    : {}),
              }),
              '--',
              '--locked',
            ]
          : []),
      ],
      cwd: tauriRoot,
    });
    if (symbols) {
      const binary = join(tauriRoot, 'target', 'release', 'Crystal');
      const dsym = `${binary}.dSYM`;
      await deps.run({
        command: 'dsymutil',
        args: [binary, '-o', dsym],
        cwd: tauriRoot,
      });
      await deps.run({
        command: join(repoRoot, 'node_modules', '.bin', 'sentry-cli'),
        args: [
          'debug-files',
          'upload',
          '--wait',
          '--org',
          symbols.org,
          '--project',
          symbols.project,
          dsym,
        ],
        cwd: repoRoot,
      });
    }
    await publishSignedArtifact(releaseBundlePath, appBundlePath, signing);
    return;
  }
  if (mode === 'e2e') {
    // The standalone build must use the same test stack as the CLI. The
    // provider opener parses this URL before React mounts, even without login.
    const { origin } = resolveE2EApiServer(deps.env ?? process.env);
    const artifact = resolveNativeE2EArtifact(repoRoot, {
      readFile,
      realpath: deps.realpath,
      tmpDirectory: deps.tmpDirectory,
    });
    const e2eOverlay = JSON.parse(
      readFile(join(tauriRoot, 'tauri.e2e.conf.json')),
    ) as Record<string, unknown>;
    const e2eConfig = {
      ...e2eOverlay,
      ...artifact.profile.configOverlay,
      plugins: {
        'deep-link': { desktop: { schemes: [artifact.profile.authScheme] } },
      },
    };

    const signing = credentialSigning(artifact.profile.identifier);
    await prepareFrontend();
    await prepareLocalAi();
    await prepareThirdPartyLicenses();
    await deps.run({
      command: 'pnpm',
      args: ['--filter', '@repo/render-core', 'build:font-oracle'],
      cwd: repoRoot,
    });
    await deps.run({
      command: 'pnpm',
      args: ['build:e2e'],
      cwd: nativeRoot,
      env: {
        VITE_NATIVE_AUTH_SCHEME: artifact.profile.authScheme,
        VITE_API_URL: origin,
        VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
      },
    });
    remove(artifact.sourceBundlePath);
    await deps.run({
      command: 'cargo',
      env: {
        CRYSTAL_LOCAL_LIBRARY_API_URL: origin,
      },
      args: [
        'tauri',
        'build',
        '--no-sign',
        '--features',
        'e2e-runtime',
        '--config',
        JSON.stringify(e2eConfig),
      ],
      cwd: tauriRoot,
    });
    await publishSignedArtifact(
      artifact.sourceBundlePath,
      artifact.appBundlePath,
      signing,
    );
    assertNativeE2EArtifact(artifact, { readFile });
    return;
  }
  if (mode !== 'dev') {
    throw new Error(`Unsupported native lifecycle mode: ${mode}`);
  }
  const stack = currentDevStack(deps.env ?? process.env);
  const tauriConfig = readNativeTauriConfig(repoRoot, readFile);
  const profile = createNativeDevProfile(
    stack,
    requireCanonicalIdentifier(tauriConfig.identifier),
  );
  const authScheme = nativeDevAuthScheme(stack);
  const windowTitle = `${profile.appName} · ${(deps.worktreeLabel ?? (() => gitWorktreeLabel(repoRoot)))()}`;
  const windows = tauriConfig.app?.windows?.map((window) =>
    window.label === 'main' ? { ...window, title: windowTitle } : window,
  );
  const devAccount = (deps.env ?? process.env).VITE_DEV_ACCOUNT === 'true';
  const devFeatures = devAccount ? ['--features', 'dev-account'] : [];
  const devConfig = {
    identifier: profile.identifier,
    ...(windows === undefined ? {} : { app: { windows } }),
    plugins: {
      'deep-link': { desktop: { schemes: [authScheme] } },
    },
  };
  if (target) {
    const helpers = await prepareDesktopHelpers();
    const env = deps.env ?? process.env;
    // Without a hosted API, Vite's dev preview serves VITE_API_URL as its own
    // origin (the proxy target is the unreachable local stack). Match that in
    // native code so its product-request and MCP origin checks agree.
    const apiUrl = env.VITE_API_URL ?? stack.nativeOrigin;
    // The document must keep its packaged origin (`http://tauri.localhost` on
    // Windows, `tauri://localhost` on Linux): bearer sessions, the native
    // credential and HTTP transports, and the hosted API's origin policy all
    // depend on it. Vite still serves the modules, as it does for the macOS app.
    const desktopFrontendDist = desktopDevFrontendDist(profile.slot);
    const desktopFrontendDirectory = join(tauriRoot, desktopFrontendDist);
    await prepareFrontend();
    await (
      deps.waitForDevServer ??
      ((origin) => waitForNativeDevServer(globalThis.fetch, undefined, origin))
    )(stack.nativeOrigin);
    makeDirectory(desktopFrontendDirectory);
    writeFile(
      join(desktopFrontendDirectory, 'index.html'),
      createNativeDevHtml(
        readFile(join(nativeRoot, 'index.html')),
        stack.nativeOrigin,
      ),
    );
    let debugBinary: string | undefined;
    await deps.run({
      command: 'cargo',
      env: {
        ...helpers.env,
        CRYSTAL_MCP_DEV_BINARY_NAME: profile.appName,
        VITE_MCP_WEB_ORIGIN: env.VITE_MCP_WEB_ORIGIN ?? stack.webOrigin,
        VITE_API_URL: apiUrl,
        CRYSTAL_LOCAL_LIBRARY_API_URL: apiUrl,
      },
      args: desktopDevBuildArgs(
        devFeatures,
        desktopDevTauriConfig(
          devConfig,
          profile.appName,
          desktopFrontendDist,
          helpers.resources,
        ),
        // Older Tauri CLIs need an explicit target to rename Cargo's output
        // in the correct directory when CARGO_BUILD_TARGET is set.
        env.CARGO_BUILD_TARGET,
      ),
      cwd: tauriRoot,
      onStdoutLine(line) {
        debugBinary =
          desktopDevBinaryPath(line, profile.appName) ?? debugBinary;
      },
    });
    if (debugBinary === undefined) {
      throw new Error(
        'Cargo did not report the desktop development executable.',
      );
    }
    if (!exists(debugBinary)) {
      throw new Error(
        `The desktop development app was not built at ${debugBinary}.`,
      );
    }
    // Stay in the launcher's process tree so its job object (or process
    // group) closes the app together with Vite.
    await deps.run({
      command: debugBinary,
      args: [],
      cwd: tauriRoot,
    });
    return;
  }
  const stagingDirectory = join(
    resolve(deps.tmpDirectory ?? tmpdir(), 'crystal-dev-app-bundles'),
    `s${profile.slot}`,
  );
  const infoPlistPath = join(stagingDirectory, 'Info.plist');
  const frontendDirectory = join(stagingDirectory, 'frontend');
  const sourceBundlePath = join(
    tauriRoot,
    'target',
    'debug',
    'bundle',
    'macos',
    'Crystal.app',
  );
  const appBundlePath = join('/Applications', `${profile.appName}.app`);
  // `pnpm native:dev` signs in to the fixed dev account (src/dev/devAccount.ts), which
  // touches no Keychain, so it needs no Apple signing identity.
  const signing = devAccount
    ? KEYCHAIN_FREE_DEV_SIGNING
    : credentialSigning(profile.identifier);
  makeDirectory(stagingDirectory);
  writeFile(infoPlistPath, appIdentityPlist(profile.appName, authScheme));
  await prepareFrontend();
  await (
    deps.waitForDevServer ??
    ((origin) => waitForNativeDevServer(globalThis.fetch, undefined, origin))
  )(stack.nativeOrigin);
  makeDirectory(frontendDirectory);
  writeFile(
    join(frontendDirectory, 'index.html'),
    createNativeDevHtml(
      readFile(join(nativeRoot, 'index.html')),
      stack.nativeOrigin,
    ),
  );
  // Local AI is built from the private server source. Without that checkout the fixed dev
  // account still runs, without the on-device agent and MCP: the bundle gets an empty folder.
  if (devAccount && !exists(join(privateServer, 'package.json'))) {
    console.warn(
      '[native:dev] No crystal-server checkout: building without Local AI (no on-device agent or MCP).',
    );
    // Replace, not reuse: a helper left by an earlier build with the checkout would be bundled.
    remove(join(tauriRoot, 'resources', 'local-ai'));
    makeDirectory(join(tauriRoot, 'resources', 'local-ai'));
  } else await prepareLocalAi();
  await prepareThirdPartyLicenses();
  remove(sourceBundlePath);
  await deps.run({
    command: 'cargo',
    env: {
      CRYSTAL_LOCAL_LIBRARY_API_URL:
        (deps.env ?? process.env).VITE_API_URL ??
        currentDevStack(deps.env ?? process.env).apiOrigin,
    },
    args: [
      'tauri',
      'build',
      '--debug',
      '--no-sign',
      ...devFeatures,
      '--config',
      JSON.stringify({
        ...devConfig,
        // The executable carries the app name too, so a process list tells slots apart.
        mainBinaryName: profile.appName,
        build: { devUrl: null, frontendDist: frontendDirectory },
        bundle: {
          macOS: { infoPlist: infoPlistPath },
        },
      }),
    ],
    cwd: tauriRoot,
  });
  // Stage and verify the new app before touching the last working installation.
  // Both temporary paths live in /Applications so promotion is a rename.
  const suffix = (deps.uniqueId ?? randomUUID)();
  const stagedAppPath = join(
    '/Applications',
    `.${profile.appName}.${suffix}.staging.app`,
  );
  const backupAppPath = join(
    '/Applications',
    `.${profile.appName}.${suffix}.backup.app`,
  );
  let backedUp = false;
  try {
    copy(sourceBundlePath, stagedAppPath);
    await signMacosApp({
      app: stagedAppPath,
      repoRoot,
      run: deps.run,
      signing,
    });
    await deps.run({
      command: 'swift',
      args: [
        join(nativeRoot, 'scripts', 'dev', 'quit-worktree-app.swift'),
        profile.identifier,
      ],
      cwd: tauriRoot,
    });
    if (exists(appBundlePath)) {
      rename(appBundlePath, backupAppPath);
      backedUp = true;
    }
    try {
      rename(stagedAppPath, appBundlePath);
    } catch (installError) {
      if (backedUp) {
        try {
          rename(backupAppPath, appBundlePath);
        } catch (rollbackError) {
          throw new AggregateError(
            [installError, rollbackError],
            `Could not restore the previous Crystal app; it remains at ${backupAppPath}`,
          );
        }
      }
      throw installError;
    }
    if (backedUp) remove(backupAppPath);
  } finally {
    remove(stagedAppPath);
  }
  // LaunchServices otherwise connects the app's stderr to /dev/null.
  const stderrPath = join(stagingDirectory, 'native.stderr.log');
  writeFile(stderrPath, '');
  // `open` starts the app without this environment; development switches (CRYSTAL_DEV_*) are
  // forwarded explicitly. The app honours them only in debug builds.
  const developmentEnvironment = Object.entries(process.env).flatMap(
    ([name, value]) =>
      name.startsWith('CRYSTAL_DEV_') && value !== undefined
        ? ['--env', `${name}=${value}`]
        : [],
  );
  await deps.run({
    command: 'open',
    args: [
      '-W',
      ...developmentEnvironment,
      '--stderr',
      stderrPath,
      appBundlePath,
    ],
    cwd: tauriRoot,
  });
}

export function runNativeProcess(step: NativeProcessStep): Promise<void> {
  return new Promise((resolveStep, rejectStep) => {
    const { executable, args } = buildInvocation(step.command, step.args);
    const child = spawn(executable, args, {
      cwd: step.cwd,
      env: { ...process.env, ...step.env },
      stdio: step.onStdoutLine ? ['inherit', 'pipe', 'inherit'] : 'inherit',
    });
    if (child.stdout && step.onStdoutLine) {
      createInterface({ input: child.stdout }).on('line', step.onStdoutLine);
    }
    child.once('error', rejectStep);
    // Wait for the piped output to drain before choosing the executable.
    child.once(step.onStdoutLine ? 'close' : 'exit', (code, signal) => {
      if (signal !== null) {
        rejectStep(new Error(`${step.command} terminated by signal ${signal}`));
        return;
      }
      if (code !== 0) {
        rejectStep(
          new Error(`${step.command} exited with status ${String(code)}`),
        );
        return;
      }
      resolveStep();
    });
  });
}

const scriptPath = fileURLToPath(import.meta.url);
const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === scriptPath;

if (isMain) {
  const repoRoot = resolve(dirname(scriptPath), '..', '..', '..', '..');
  runNativeLifecycle(parseNativeLifecycleMode(process.argv.slice(2)), {
    repoRoot,
    run: runNativeProcess,
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
