import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

import { signMacosApp, type MacosAppSigning } from './macosSigning.ts';

const CANONICAL_IDENTIFIER_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/u;
const DEV_SIGNING_IDENTITY = 'Crystal Local Development';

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
}

interface NativeLifecycleDeps extends NativeWorktreeProfileDeps {
  readonly repoRoot: string;
  readonly readFile?: (path: string) => string;
  readonly readExecutableHeader?: (path: string) => Uint8Array;
  readonly tmpDirectory?: string;
  readonly remove?: (path: string) => void;
  readonly makeDirectory?: (path: string) => void;
  readonly copy?: (source: string, destination: string) => void;
  readonly exists?: (path: string) => boolean;
  readonly rename?: (source: string, destination: string) => void;
  readonly uniqueId?: () => string;
  readonly signingIdentities?: () => string;
  readonly writeFile?: (path: string, content: string) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly release?: Readonly<{
    version: string;
    outputDirectory: string;
    signing?: MacosAppSigning;
  }>;
  readonly refreshLocalAiManifest?: (app: string) => Promise<void>;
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

function plistStringValue(plist: string, key: string): string | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(
    `<key>\\s*${escapedKey}\\s*</key>\\s*<string>\\s*([^<]+?)\\s*</string>`,
    'u',
  ).exec(plist)?.[1];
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
  const repoRoot = resolve(deps.repoRoot);
  const nativeRoot = join(repoRoot, 'apps', 'native');
  const tauriRoot = join(nativeRoot, 'src-tauri');
  const releaseBundlePath = join(
    tauriRoot,
    'target',
    'release',
    'bundle',
    'macos',
    'Crystal.app',
  );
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
  const publishSignedArtifact = async (
    sourceBundlePath: string,
    appBundlePath: string,
  ): Promise<void> => {
    remove(appBundlePath);
    makeDirectory(dirname(appBundlePath));
    copy(sourceBundlePath, appBundlePath);
    if (mode === 'release') {
      const appVersion = plistStringValue(
        readFile(join(appBundlePath, 'Contents', 'Info.plist')),
        'CFBundleShortVersionString',
      );
      if (
        appVersion === undefined ||
        (deps.release !== undefined && appVersion !== deps.release.version)
      ) {
        throw new Error(
          'Provider catalog requires the matching release bundle version',
        );
      }
      const source: { schema: number; artifacts: { architecture: string }[] } =
        JSON.parse(
          readFileSync(
            new URL(
              '../../src-tauri/src/local_ai/provider_tools/catalog.json',
              import.meta.url,
            ),
            'utf8',
          ),
        );
      const readExecutableHeader =
        deps.readExecutableHeader ??
        ((path: string) => {
          const file = openSync(path, 'r');
          try {
            const header = Buffer.alloc(8);
            if (readSync(file, header, 0, 8, 0) !== 8)
              throw new Error('Incomplete Crystal executable header');
            return header;
          } finally {
            closeSync(file);
          }
        });
      const header = readExecutableHeader(
        join(appBundlePath, 'Contents', 'MacOS', 'Crystal'),
      );
      const cpu =
        header.length === 8 &&
        header[0] === 0xcf &&
        header[1] === 0xfa &&
        header[2] === 0xed &&
        header[3] === 0xfe
          ? new DataView(
              header.buffer,
              header.byteOffset,
              header.byteLength,
            ).getUint32(4, true)
          : undefined;
      const architecture =
        cpu === 0x0100000c
          ? 'aarch64'
          : cpu === 0x01000007
            ? 'x86_64'
            : undefined;
      const artifacts = source.artifacts.filter(
        (artifact) => artifact.architecture === architecture,
      );
      if (
        source.schema !== 1 ||
        architecture === undefined ||
        artifacts.length !== 2
      ) {
        throw new Error(
          'Provider catalog requires two artifacts for the native architecture',
        );
      }
      writeFile(
        join(appBundlePath, 'Contents', 'Resources', 'provider-catalog.json'),
        JSON.stringify({
          schema: source.schema,
          appVersion,
          architecture,
          artifacts,
        }),
      );
    }
    await signMacosApp({
      app: appBundlePath,
      repoRoot,
      run: deps.run,
      signing: deps.release?.signing ?? { kind: 'adhoc' },
      refreshManifest: deps.refreshLocalAiManifest,
    });
  };
  const prepareFrontend = (): Promise<void> =>
    deps.run({
      command: 'pnpm',
      args: ['prepare:wasm'],
      cwd: nativeRoot,
    });
  const prepareLocalAi = async (): Promise<void> => {
    await deps.run({
      command: 'pnpm',
      args: [
        '--dir',
        join(repoRoot, '.private', 'crystal-server', 'apps', 'server'),
        'run',
        'build:local-ai',
      ],
      cwd: repoRoot,
    });
    await deps.run({
      command: 'pnpm',
      args: ['prepare:local-ai'],
      cwd: nativeRoot,
    });
  };

  if (mode === 'release') {
    const profile = createNativeWorktreeProfile(
      repoRoot,
      canonicalNativeIdentifier(repoRoot, readFile),
      deps,
    );
    const appBundlePath = deps.release
      ? join(resolve(deps.release.outputDirectory), 'Crystal.app')
      : join(
          resolve(deps.tmpDirectory ?? tmpdir(), 'crystal-release-app-bundles'),
          profile.workspaceDigest,
          'Crystal.app',
        );

    // An explicit VITE_API_URL (a real release) passes through untouched;
    // a local release build talks to the local dev stack.
    const env = deps.env ?? process.env;
    await prepareFrontend();
    await prepareLocalAi();
    await deps.run({
      command: 'pnpm',
      args: ['build:frontend'],
      cwd: nativeRoot,
      ...(env.VITE_API_URL === undefined
        ? { env: { VITE_API_URL: currentDevStack(env).apiOrigin } }
        : {}),
    });
    remove(releaseBundlePath);
    await deps.run({
      command: 'cargo',
      args: [
        'tauri',
        'build',
        '--no-sign',
        ...(deps.release
          ? [
              '--ci',
              '--config',
              JSON.stringify({ version: deps.release.version }),
              '--',
              '--locked',
            ]
          : []),
      ],
      cwd: tauriRoot,
    });
    await publishSignedArtifact(releaseBundlePath, appBundlePath);
    return;
  }
  if (mode === 'e2e') {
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
    };

    await prepareFrontend();
    await prepareLocalAi();
    await deps.run({
      command: 'pnpm',
      args: ['--filter', '@repo/render-core', 'build:font-oracle'],
      cwd: repoRoot,
    });
    await deps.run({
      command: 'pnpm',
      args: ['build:e2e'],
      cwd: nativeRoot,
    });
    remove(artifact.sourceBundlePath);
    await deps.run({
      command: 'cargo',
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
    );
    assertNativeE2EArtifact(artifact, { readFile });
    return;
  }
  if (mode !== 'dev') {
    throw new Error(`Unsupported native lifecycle mode: ${mode}`);
  }
  const stack = currentDevStack(deps.env ?? process.env);
  const includeLocalAi =
    (deps.env ?? process.env).VITE_NATIVE_LOCAL_AI !== 'false';
  const tauriConfig = readNativeTauriConfig(repoRoot, readFile);
  const profile = createNativeDevProfile(
    stack,
    requireCanonicalIdentifier(tauriConfig.identifier),
  );
  const authScheme = nativeDevAuthScheme(stack, deps.env ?? process.env);
  const windowTitle = `${profile.appName} · ${(deps.worktreeLabel ?? (() => gitWorktreeLabel(repoRoot)))()}`;
  const windows = tauriConfig.app?.windows?.map((window) =>
    window.label === 'main' ? { ...window, title: windowTitle } : window,
  );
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
  const signingIdentities =
    deps.signingIdentities ??
    (() =>
      execFileSync(
        '/usr/bin/security',
        ['find-identity', '-v', '-p', 'codesigning'],
        { encoding: 'utf8' },
      ));
  if (!signingIdentities().includes(`"${DEV_SIGNING_IDENTITY}"`)) {
    throw new Error(
      `Create the ${DEV_SIGNING_IDENTITY} code-signing certificate in Keychain Access before running native:dev (see apps/native/README.md).`,
    );
  }
  makeDirectory(stagingDirectory);
  writeFile(
    infoPlistPath,
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>${profile.appName}</string><key>CFBundleDisplayName</key><string>${profile.appName}</string><key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>${authScheme}</string><key>CFBundleURLSchemes</key><array><string>${authScheme}</string></array></dict></array></dict></plist>\n`,
  );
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
  if (includeLocalAi) await prepareLocalAi();
  remove(sourceBundlePath);
  await deps.run({
    command: 'cargo',
    args: [
      'tauri',
      'build',
      '--debug',
      '--no-sign',
      '--config',
      JSON.stringify({
        identifier: profile.identifier,
        // The executable carries the app name too, so a process list tells slots apart.
        mainBinaryName: profile.appName,
        build: { devUrl: null, frontendDist: frontendDirectory },
        ...(windows === undefined ? {} : { app: { windows } }),
        bundle: {
          macOS: { infoPlist: infoPlistPath },
          // JSON Merge Patch removes the macOS resource from tauri.macos.conf.json.
          ...(!includeLocalAi
            ? { resources: { 'resources/local-ai': null } }
            : {}),
        },
        plugins: {
          'deep-link': { desktop: { schemes: [authScheme] } },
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
      signing: { kind: 'development', identity: DEV_SIGNING_IDENTITY },
      includeLocalAi,
      refreshManifest: deps.refreshLocalAiManifest,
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
  await deps.run({
    command: 'open',
    args: ['-W', appBundlePath],
    cwd: tauriRoot,
  });
}

export function runNativeProcess(step: NativeProcessStep): Promise<void> {
  return new Promise((resolveStep, rejectStep) => {
    const child = spawn(step.command, step.args, {
      cwd: step.cwd,
      env: { ...process.env, ...step.env },
      stdio: 'inherit',
    });
    child.once('error', rejectStep);
    child.once('exit', (code, signal) => {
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
