import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CANONICAL_IDENTIFIER_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/u;

export interface NativeWorktreeProfile {
  readonly workspaceDigest: string;
  readonly identifier: string;
  readonly configOverlay: {
    readonly identifier: string;
  };
}

interface NativeWorktreeProfileDeps {
  readonly realpath?: (path: string) => string;
}

export type NativeLifecycleMode = 'dev' | 'e2e' | 'release';

export function parseNativeLifecycleMode(
  args: readonly string[],
): NativeLifecycleMode {
  const [mode] = args;
  if (
    args.length !== 1 ||
    (mode !== 'dev' && mode !== 'e2e' && mode !== 'release')
  ) {
    throw new Error('Expected exactly one native mode: dev, e2e, or release');
  }
  return mode;
}

export interface NativeProcessStep {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

interface NativeLifecycleDeps extends NativeWorktreeProfileDeps {
  readonly repoRoot: string;
  readonly readFile?: (path: string) => string;
  readonly tmpDirectory?: string;
  readonly remove?: (path: string) => void;
  readonly makeDirectory?: (path: string) => void;
  readonly copy?: (source: string, destination: string) => void;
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
    configOverlay: { identifier },
  };
}

function canonicalNativeIdentifier(
  repoRoot: string,
  readFile: (path: string) => string,
): string {
  const config = JSON.parse(
    readFile(join(repoRoot, 'apps', 'native', 'src-tauri', 'tauri.conf.json')),
  ) as { readonly identifier?: unknown };
  return requireCanonicalIdentifier(config.identifier);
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

async function signMacosApp(
  appBundlePath: string,
  repoRoot: string,
  tauriRoot: string,
  run: (step: NativeProcessStep) => Promise<void>,
): Promise<void> {
  const pluginHostBundlePath = join(
    appBundlePath,
    'Contents',
    'XPCServices',
    'CrystalPluginHost.xpc',
  );
  const pluginHostEntitlements = join(
    repoRoot,
    'packages',
    'plugins',
    'plugin-runtime-native',
    'macos',
    'plugin-host.entitlements',
  );

  // File-provider metadata is copied into the generated bundle and macOS
  // rejects it during signing. Clean the final artifact, then sign nested code
  // before the containing application.
  await run({
    command: '/usr/bin/xattr',
    args: ['-c', '-r', appBundlePath],
    cwd: tauriRoot,
  });
  await run({
    command: 'codesign',
    args: [
      '--force',
      '--sign',
      '-',
      '--entitlements',
      pluginHostEntitlements,
      pluginHostBundlePath,
    ],
    cwd: tauriRoot,
  });
  await run({
    command: 'codesign',
    args: ['--force', '--sign', '-', appBundlePath],
    cwd: tauriRoot,
  });
  await run({
    command: 'codesign',
    args: [
      '--verify',
      '--strict',
      '--test-requirement',
      '=entitlement["com.apple.security.app-sandbox"] exists',
      pluginHostBundlePath,
    ],
    cwd: tauriRoot,
  });
  await run({
    command: 'codesign',
    args: ['--verify', '--deep', '--strict', appBundlePath],
    cwd: tauriRoot,
  });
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
  const publishSignedArtifact = async (
    sourceBundlePath: string,
    appBundlePath: string,
  ): Promise<void> => {
    remove(appBundlePath);
    makeDirectory(dirname(appBundlePath));
    copy(sourceBundlePath, appBundlePath);
    await signMacosApp(appBundlePath, repoRoot, tauriRoot, deps.run);
  };
  const prepareFrontend = (): Promise<void> =>
    deps.run({
      command: 'pnpm',
      args: ['prepare:wasm'],
      cwd: nativeRoot,
    });

  if (mode === 'release') {
    const profile = createNativeWorktreeProfile(
      repoRoot,
      canonicalNativeIdentifier(repoRoot, readFile),
      deps,
    );
    const appBundlePath = join(
      resolve(deps.tmpDirectory ?? tmpdir(), 'crystal-release-app-bundles'),
      profile.workspaceDigest,
      'Crystal.app',
    );

    await prepareFrontend();
    await deps.run({
      command: 'pnpm',
      args: ['build:frontend'],
      cwd: nativeRoot,
    });
    remove(releaseBundlePath);
    await deps.run({
      command: 'cargo',
      args: ['tauri', 'build', '--no-sign'],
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
  const profile = createNativeWorktreeProfile(
    repoRoot,
    canonicalNativeIdentifier(
      repoRoot,
      deps.readFile ?? ((path) => readFileSync(path, 'utf8')),
    ),
    deps,
  );

  await deps.run({
    command: 'cargo',
    args: ['tauri', 'dev', '--config', JSON.stringify(profile.configOverlay)],
    cwd: tauriRoot,
  });
}

function runNativeProcess(step: NativeProcessStep): Promise<void> {
  return new Promise((resolveStep, rejectStep) => {
    const child = spawn(step.command, step.args, {
      cwd: step.cwd,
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
  const repoRoot = resolve(dirname(scriptPath), '..', '..', '..');
  runNativeLifecycle(parseNativeLifecycleMode(process.argv.slice(2)), {
    repoRoot,
    run: runNativeProcess,
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
