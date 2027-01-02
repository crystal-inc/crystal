import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { devStack, devStackEnv } from '../../../scripts/dev-stack.ts';
import * as desktop from '../scripts/build/desktop.ts';
import * as localMcp from '../scripts/build/localMcp.ts';
import {
  assertNativeE2EArtifact,
  createNativeDevProfile,
  createNativeWorktreeProfile,
  desktopDevBuildArgs,
  desktopDevFrontendDist,
  desktopDevTauriConfig,
  parseNativeLifecycleMode,
  resolveNativeE2EArtifact,
  runNativeLifecycle,
  type NativeProcessStep,
} from '../scripts/build/native.ts';

const credentialSigning = () => ({
  kind: 'development' as const,
  identity: 'Apple Development: Crystal',
  credentials: {
    profilePath: '/profiles/crystal.provisionprofile',
    entitlements: '<plist><dict/></plist>',
  },
});

const nativeIndexHtml =
  '<html><head></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';
const readNativeFile = (path: string) =>
  path.endsWith('/index.html')
    ? nativeIndexHtml
    : JSON.stringify({ identifier: 'com.crystal.design' });

describe('native lifecycle', () => {
  it('derives a worktree profile for E2E and release staging', () => {
    const profile = createNativeWorktreeProfile(
      '/workspace/crystal',
      'com.crystal.design',
      { realpath: () => '/canonical/worktree' },
    );

    expect(profile).toEqual({
      workspaceDigest: '898c3b4ab794',
      identifier: 'com.crystal.design.dev.w898c3b4ab794',
      authScheme: 'crystal-auth-dev-898c3b4ab794',
      configOverlay: {
        identifier: 'com.crystal.design.dev.w898c3b4ab794',
      },
    });
  });

  it('derives the dev app identity from the dev-stack slot', () => {
    expect(createNativeDevProfile(devStack(0), 'com.crystal.design')).toEqual({
      slot: 0,
      identifier: 'com.crystal.design.dev.s0',
      authScheme: 'crystal-auth-dev-s0',
      appName: 'Crystal 3011',
    });
    expect(() => createNativeDevProfile(devStack(0), 'Not An Id')).toThrow(
      /canonical bundle identifier/u,
    );
  });

  it('stages a packaged-origin document for desktop development builds', () => {
    const frontendDist = desktopDevFrontendDist(1);
    expect(frontendDist).toBe('target/crystal-dev-app-bundles/s1/frontend');
    // Tauri parses an absolute Windows path as a URL, so the staged frontend
    // directory must stay relative to apps/native/src-tauri.
    expect(frontendDist.startsWith('/')).toBe(false);
    expect(/^[A-Za-z]:/u.test(frontendDist)).toBe(false);
    const config = desktopDevTauriConfig(
      {
        identifier: 'com.crystal.design.dev.s1',
        plugins: {
          'deep-link': { desktop: { schemes: ['crystal-auth-dev-s1'] } },
        },
      },
      'Crystal 3111',
      frontendDist,
      { 'target/crystal-mcp/win32-x64/': 'local-mcp/' },
    );
    expect(config).toEqual({
      identifier: 'com.crystal.design.dev.s1',
      plugins: {
        'deep-link': { desktop: { schemes: ['crystal-auth-dev-s1'] } },
      },
      mainBinaryName: 'Crystal 3111',
      build: { devUrl: null, frontendDist },
      bundle: {
        resources: { 'target/crystal-mcp/win32-x64/': 'local-mcp/' },
      },
    });
    expect(desktopDevBuildArgs(['--features', 'dev-account'], config)).toEqual([
      'tauri',
      'build',
      '--debug',
      '--no-bundle',
      '--no-sign',
      '--features',
      'dev-account',
      '--config',
      JSON.stringify(config),
      '--',
      '--message-format=json-render-diagnostics',
    ]);
  });

  it.each([
    {
      source: 'implicit target',
      triple: undefined,
      explicit: false,
      extension: '',
    },
    {
      source: 'build.target',
      triple: 'x86_64-unknown-linux-gnu',
      explicit: false,
      extension: '',
    },
    {
      source: 'CARGO_BUILD_TARGET',
      triple: 'x86_64-pc-windows-msvc',
      explicit: true,
      extension: '.exe',
    },
  ])(
    'launches the reported desktop build with $source',
    async ({ triple, explicit, extension }) => {
      const target = vi
        .spyOn(desktop, 'desktopTarget')
        .mockReturnValue(triple ?? 'x86_64-unknown-linux-gnu');
      const mcp = vi.spyOn(localMcp, 'prepareLocalMcp').mockResolvedValue({
        resources: {},
        env: { CRYSTAL_MCP_MANIFEST_SHA256: '' },
      });
      onTestFinished(() => {
        target.mockRestore();
        mcp.mockRestore();
      });

      const repoRoot = join(process.cwd(), 'fixture');
      const customTarget = join(repoRoot, 'custom cargo target');
      const directory = join(
        customTarget,
        ...(triple ? [triple] : []),
        'debug',
      );
      const expected = join(directory, `Crystal 3111${extension}`);
      const stale = join(
        repoRoot,
        'apps',
        'native',
        'src-tauri',
        'target',
        'debug',
        `Crystal 3111${extension}`,
      );
      const run = vi.fn(async (step: NativeProcessStep) => {
        if (step.command !== 'cargo') return;
        step.onStdoutLine?.(
          JSON.stringify({
            reason: 'compiler-artifact',
            target: { name: 'Crystal' },
            executable: join(directory, `Crystal${extension}`),
          }),
        );
        step.onStdoutLine?.(
          JSON.stringify({ reason: 'build-finished', success: true }),
        );
      });
      const exists = vi.fn(
        (path: string) => path === expected || path === stale,
      );
      await runNativeLifecycle('dev', {
        repoRoot,
        env: {
          ...devStackEnv(devStack(1)),
          CARGO_TARGET_DIR: customTarget,
          CARGO_BUILD_TARGET: explicit ? triple : undefined,
        },
        readFile: (path) =>
          path.endsWith(join('native', 'index.html'))
            ? nativeIndexHtml
            : JSON.stringify({ identifier: 'com.crystal.design' }),
        exists,
        makeDirectory: () => {},
        writeFile: () => {},
        worktreeLabel: () => 'desktop-dev',
        waitForDevServer: async () => {},
        run,
      });
      const build = run.mock.calls.find(
        ([step]) => step.command === 'cargo',
      )?.[0];
      if (explicit) {
        expect(build?.args).toEqual(
          expect.arrayContaining(['--target', triple]),
        );
      } else {
        expect(build?.args).not.toContain('--target');
      }
      expect(exists).not.toHaveBeenCalledWith(stale);
      expect(run).toHaveBeenLastCalledWith({
        command: expected,
        args: [],
        cwd: join(repoRoot, 'apps', 'native', 'src-tauri'),
      });
    },
  );

  it('registers its own slot scheme against the hosted server, with local AI and MCP bundled, without a Node runtime', async () => {
    const steps: NativeProcessStep[] = [];
    const files: string[] = [];
    await runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      credentialSigning,
      readFile: readNativeFile,
      env: {
        ...devStackEnv(devStack(0)),
        VITE_NATIVE_AUTH_SCHEME: 'crystal-auth',
      },
      worktreeLabel: () => 'hosted',
      waitForDevServer: async () => {},
      tmpDirectory: '/tmp',
      uniqueId: () => 'test-hosted-install',
      exists: () => false,
      remove: () => {},
      makeDirectory: () => {},
      writeFile: (path, content) => files.push(`${path}: ${content}`),
      copy: () => {},
      rename: () => {},
      run: async (step) => {
        steps.push(step);
      },
    });
    expect(steps.some((step) => step.args.includes('build:local-ai'))).toBe(
      true,
    );
    expect(steps.some((step) => step.args.includes('prepare:local-ai'))).toBe(
      true,
    );
    const build = steps.find(
      (step) => step.command === 'cargo' && step.args.includes('build'),
    );
    expect(build).toBeDefined();
    const overlay = JSON.parse(build!.args.at(-1)!);
    expect(overlay).toMatchObject({
      identifier: 'com.crystal.design.dev.s0',
      // hosted.env names the release scheme; the dev app still registers its own, so a callback
      // never reaches another installed Crystal.
      plugins: {
        'deep-link': { desktop: { schemes: ['crystal-auth-dev-s0'] } },
      },
    });
    expect(overlay.bundle.resources).toBeUndefined();
    expect(
      steps.some(
        (step) =>
          step.args.includes('@crystal/mcp') && step.args.includes('build'),
      ),
    ).toBe(true);
    // The helpers' Node runtime is installed by the app, never signed into the bundle.
    expect(
      steps.some((step) =>
        step.args.some((arg) => arg.includes('/local-ai/bin/')),
      ),
    ).toBe(false);
    expect(
      files.some(
        (file) =>
          file.includes('/Info.plist:') &&
          file.includes('<string>crystal-auth-dev-s0</string>'),
      ),
    ).toBe(true);
  });

  it('builds the fixed dev account app ad hoc, without Apple signing or a private server checkout', async () => {
    const steps: NativeProcessStep[] = [];
    const directories: string[] = [];
    await runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      credentialSigning: () => {
        throw new Error('no provisioning profile on this Mac');
      },
      readFile: readNativeFile,
      env: { ...devStackEnv(devStack(0)), VITE_DEV_ACCOUNT: 'true' },
      worktreeLabel: () => 'dev-account',
      waitForDevServer: async () => {},
      tmpDirectory: '/tmp',
      uniqueId: () => 'test-dev-account-install',
      exists: () => false,
      remove: (path) => directories.push(`remove ${path}`),
      makeDirectory: (path) => directories.push(path),
      writeFile: () => {},
      copy: () => {},
      rename: () => {},
      run: async (step) => {
        steps.push(step);
      },
    });
    const build = steps.find(
      (step) => step.command === 'cargo' && step.args.includes('build'),
    );
    expect(build!.args).toEqual(
      expect.arrayContaining(['--features', 'dev-account']),
    );
    expect(steps.some((step) => step.args.includes('build:local-ai'))).toBe(
      false,
    );
    // An empty helper folder, even after a build that bundled the helper.
    const localAi =
      '/workspace/crystal/apps/native/src-tauri/resources/local-ai';
    expect(directories.indexOf(`remove ${localAi}`)).toBeGreaterThanOrEqual(0);
    expect(directories.indexOf(`remove ${localAi}`)).toBeLessThan(
      directories.indexOf(localAi),
    );
    const signApp = steps.find(
      (step) =>
        step.args.at(-1)?.endsWith('.app') && step.args.includes('--sign'),
    );
    expect(signApp!.args).toEqual([
      '--force',
      '--sign',
      '-',
      signApp!.args.at(-1),
    ]);
    expect(steps.some((step) => step.args.includes('provision-profile'))).toBe(
      false,
    );
  });

  it('loads the live Vite frontend inside the signed dev-stack slot app', async () => {
    const steps: NativeProcessStep[] = [];
    const files: string[] = [];
    const mainWindow = { label: 'main', title: 'Crystal', width: 1200 };
    const otherWindow = { label: 'inspector', title: 'Inspector' };
    const waitForDevServer = vi
      .fn<(origin: string) => Promise<void>>()
      .mockResolvedValue();

    await runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      credentialSigning,
      readFile: (path) =>
        path.endsWith('/index.html')
          ? nativeIndexHtml
          : JSON.stringify({
              identifier: 'com.crystal.design',
              app: { windows: [mainWindow, otherWindow] },
            }),
      env: devStackEnv(devStack(1)),
      worktreeLabel: () => 'feature/ports',
      waitForDevServer,
      tmpDirectory: '/tmp',
      uniqueId: () => 'test-install',
      exists: () => true,
      remove: (path) => files.push(`remove ${path}`),
      makeDirectory: (path) => files.push(`mkdir ${path}`),
      writeFile: (path, content) => files.push(`write ${path}: ${content}`),
      copy: (source, destination) =>
        files.push(`copy ${source} ${destination}`),
      rename: (source, destination) =>
        files.push(`rename ${source} ${destination}`),
      run: (step) => {
        steps.push(step);
        return Promise.resolve();
      },
    });

    expect(steps.slice(0, 6)).toEqual([
      {
        command: 'pnpm',
        args: ['prepare:wasm'],
        cwd: '/workspace/crystal/apps/native',
      },
      {
        command: 'pnpm',
        args: ['--filter', '@crystal/mcp', 'build'],
        cwd: '/workspace/crystal',
      },
      {
        command: 'pnpm',
        args: [
          '--dir',
          '/workspace/crystal/.private/crystal-server/apps/server',
          'run',
          'build:local-ai',
        ],
        cwd: '/workspace/crystal',
      },
      {
        command: 'pnpm',
        args: ['prepare:local-ai'],
        cwd: '/workspace/crystal/apps/native',
      },
      {
        command: 'pnpm',
        args: ['prepare:third-party-licenses'],
        cwd: '/workspace/crystal/apps/native',
      },
      {
        command: 'cargo',
        env: { CRYSTAL_LOCAL_LIBRARY_API_URL: 'http://localhost:3111' },
        args: [
          'tauri',
          'build',
          '--debug',
          '--no-sign',
          '--config',
          JSON.stringify({
            identifier: 'com.crystal.design.dev.s1',
            app: {
              windows: [
                { ...mainWindow, title: 'Crystal 3111 · feature/ports' },
                otherWindow,
              ],
            },
            plugins: {
              'deep-link': { desktop: { schemes: ['crystal-auth-dev-s1'] } },
            },
            mainBinaryName: 'Crystal 3111',
            build: {
              devUrl: null,
              frontendDist: '/tmp/crystal-dev-app-bundles/s1/frontend',
            },
            bundle: {
              macOS: {
                infoPlist: '/tmp/crystal-dev-app-bundles/s1/Info.plist',
              },
            },
          }),
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
    ]);
    expect(waitForDevServer).toHaveBeenCalledWith('http://localhost:5272');
    expect(steps.some((step) => step.args.includes('build:frontend'))).toBe(
      false,
    );
    expect(files).toContainEqual(
      expect.stringContaining('http://localhost:5272/@vite/client'),
    );
    expect(files).toContainEqual(
      expect.stringContaining('http://localhost:5272/src/main.tsx'),
    );
    expect(files).toContainEqual(
      expect.stringContaining('http://localhost:5272/@react-refresh'),
    );
    const plist = files.find((event) =>
      event.startsWith('write /tmp/crystal-dev-app-bundles/s1/Info.plist'),
    );
    expect(plist).toContain(
      '<key>CFBundleName</key><string>Crystal 3111</string>',
    );
    expect(plist).toContain(
      '<key>CFBundleDisplayName</key><string>Crystal 3111</string>',
    );
    expect(plist).toContain('<string>crystal-auth-dev-s1</string>');
    expect(files).toContain(
      'copy /workspace/crystal/apps/native/src-tauri/target/debug/bundle/macos/Crystal.app /Applications/.Crystal 3111.test-install.staging.app',
    );
    expect(files).toContain(
      'rename /Applications/Crystal 3111.app /Applications/.Crystal 3111.test-install.backup.app',
    );
    expect(files).toContain(
      'rename /Applications/.Crystal 3111.test-install.staging.app /Applications/Crystal 3111.app',
    );
    expect(steps).toContainEqual({
      command: 'swift',
      args: [
        '/workspace/crystal/apps/native/scripts/dev/quit-worktree-app.swift',
        'com.crystal.design.dev.s1',
      ],
      cwd: '/workspace/crystal/apps/native/src-tauri',
    });
    expect(steps).toContainEqual({
      command: 'codesign',
      args: [
        '--force',
        '--sign',
        'Apple Development: Crystal',
        '--entitlements',
        expect.stringContaining('/credentials.plist'),
        '/Applications/.Crystal 3111.test-install.staging.app',
      ],
      cwd: '/workspace/crystal/apps/native/src-tauri',
    });
    expect(files).toContain(
      'write /tmp/crystal-dev-app-bundles/s1/native.stderr.log: ',
    );
    expect(steps.at(-1)).toEqual({
      command: 'open',
      args: [
        '-W',
        '--stderr',
        '/tmp/crystal-dev-app-bundles/s1/native.stderr.log',
        '/Applications/Crystal 3111.app',
      ],
      cwd: '/workspace/crystal/apps/native/src-tauri',
    });
  });

  it('runs a bare native dev on slot 0, the historical ports', async () => {
    const steps: NativeProcessStep[] = [];
    const files: string[] = [];
    const waitForDevServer = vi
      .fn<(origin: string) => Promise<void>>()
      .mockResolvedValue();
    await runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      credentialSigning,
      readFile: readNativeFile,
      waitForDevServer,
      env: {},
      worktreeLabel: () => 'main',
      uniqueId: () => 'slot-zero',
      tmpDirectory: '/tmp',
      makeDirectory: () => {},
      writeFile: (_path, content) => files.push(content),
      copy: () => {},
      remove: () => {},
      rename: () => {},
      run: (step) => {
        steps.push(step);
        return Promise.resolve();
      },
    });
    expect(waitForDevServer).toHaveBeenCalledWith('http://localhost:5172');
    expect(files).toContainEqual(
      expect.stringContaining('http://localhost:5172/src/main.tsx'),
    );
    expect(steps.some((step) => step.args.includes('build:frontend'))).toBe(
      false,
    );
    expect(steps.at(-1)?.args).toEqual([
      '-W',
      '--stderr',
      '/tmp/crystal-dev-app-bundles/s0/native.stderr.log',
      '/Applications/Crystal 3011.app',
    ]);
  });

  it('keeps the installed app when the staged signature fails', async () => {
    const files: string[] = [];
    const steps: string[] = [];
    await expect(
      runNativeLifecycle('dev', {
        repoRoot: '/workspace/crystal',
        credentialSigning,
        readFile: readNativeFile,
        waitForDevServer: () => Promise.resolve(),
        realpath: () => '/canonical/worktree',
        worktreeLabel: () => 'main',
        uniqueId: () => 'failed-signature',
        env: {},
        remove: (path) => files.push(`remove ${path}`),
        makeDirectory: () => {},
        writeFile: () => {},
        copy: (source, destination) =>
          files.push(`copy ${source} ${destination}`),
        rename: (source, destination) =>
          files.push(`rename ${source} ${destination}`),
        run: (step) => {
          steps.push(step.command);
          if (step.command === 'codesign')
            return Promise.reject(new Error('signing failed'));
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow('signing failed');
    expect(
      files.some((event) => event === 'remove /Applications/Crystal 3011.app'),
    ).toBe(false);
    expect(files.some((event) => event.startsWith('rename '))).toBe(false);
    expect(steps).not.toContain('swift');
  });

  it('restores the previous app if promotion fails', async () => {
    const files: string[] = [];
    const app = '/Applications/Crystal 3011.app';
    const backup = '/Applications/.Crystal 3011.failed-promotion.backup.app';
    await expect(
      runNativeLifecycle('dev', {
        repoRoot: '/workspace/crystal',
        credentialSigning,
        readFile: readNativeFile,
        waitForDevServer: () => Promise.resolve(),
        realpath: () => '/canonical/worktree',
        uniqueId: () => 'failed-promotion',
        env: {},
        worktreeLabel: () => 'main',
        exists: () => true,
        remove: (path) => files.push(`remove ${path}`),
        makeDirectory: () => {},
        writeFile: () => {},
        copy: () => {},
        rename: (source, destination) => {
          files.push(`rename ${source} ${destination}`);
          if (source.endsWith('.staging.app'))
            throw new Error('promotion failed');
        },
        run: () => Promise.resolve(),
      }),
    ).rejects.toThrow('promotion failed');
    expect(files).toContain(`rename ${app} ${backup}`);
    expect(files).toContain(`rename ${backup} ${app}`);
    expect(files).not.toContain(`remove ${backup}`);
  });

  it('requires credential provisioning before building the dev app', async () => {
    const steps: NativeProcessStep[] = [];
    await expect(
      runNativeLifecycle('dev', {
        repoRoot: '/workspace/crystal',
        readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
        realpath: () => '/canonical/worktree',
        credentialSigning: () => {
          throw new Error('Apple Development profile is required');
        },
        env: {},
        makeDirectory: () => {},
        writeFile: () => {},
        run: (step) => {
          steps.push(step);
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow('Apple Development profile is required');
    expect(steps).toEqual([]);
  });

  it('builds the product release without E2E overrides and signs it inside-out', async () => {
    const steps: NativeProcessStep[] = [];
    const files: string[] = [];

    await runNativeLifecycle('release', {
      repoRoot: '/workspace/crystal',
      credentialSigning,
      env: { VITE_API_URL: 'https://api.example.test' },
      readFile: (path) =>
        path.endsWith('/Info.plist')
          ? '<plist><dict><key>CFBundleShortVersionString</key><string>0.1.0</string></dict></plist>'
          : JSON.stringify({ identifier: 'com.crystal.design' }),
      writeFile: () => {},
      readExecutableHeader: () =>
        new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1]),
      realpath: () => '/canonical/worktree',
      tmpDirectory: '/tmp',
      remove: (path) => files.push(`remove ${path}`),
      makeDirectory: (path) => files.push(`mkdir ${path}`),
      copy: (source, destination) =>
        files.push(`copy ${source} ${destination}`),
      run: (step) => {
        steps.push(step);
        return Promise.resolve();
      },
    });

    expect(files).toEqual([
      'remove /workspace/crystal/apps/native/src-tauri/target/release/bundle/macos/Crystal.app',
      'remove /tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app',
      'mkdir /tmp/crystal-release-app-bundles/898c3b4ab794',
      'copy /workspace/crystal/apps/native/src-tauri/target/release/bundle/macos/Crystal.app /tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app',
    ]);
    expect(steps).toEqual([
      {
        command: 'pnpm',
        args: ['prepare:wasm'],
        cwd: '/workspace/crystal/apps/native',
      },
      {
        command: 'pnpm',
        args: ['--filter', '@crystal/mcp', 'build'],
        cwd: '/workspace/crystal',
      },
      {
        command: 'pnpm',
        args: [
          '--dir',
          '/workspace/crystal/.private/crystal-server/apps/server',
          'run',
          'build:local-ai',
        ],
        cwd: '/workspace/crystal',
      },
      {
        command: 'pnpm',
        args: ['prepare:local-ai'],
        cwd: '/workspace/crystal/apps/native',
      },
      {
        command: 'pnpm',
        args: ['prepare:third-party-licenses'],
        cwd: '/workspace/crystal/apps/native',
      },
      {
        command: 'pnpm',
        args: ['build:frontend'],
        cwd: '/workspace/crystal/apps/native',
        env: { NODE_OPTIONS: '--max-old-space-size=4096' },
      },
      {
        command: 'cargo',
        env: { CRYSTAL_LOCAL_LIBRARY_API_URL: 'https://api.example.test' },
        args: ['tauri', 'build', '--no-sign'],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
      {
        command: '/bin/cp',
        args: [
          '/profiles/crystal.provisionprofile',
          '/tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app/Contents/embedded.provisionprofile',
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
      {
        command: '/usr/bin/xattr',
        args: [
          '-c',
          '-r',
          '/tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app',
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
      {
        command: 'codesign',
        args: [
          '--force',
          '--sign',
          'Apple Development: Crystal',
          '--entitlements',
          '/workspace/crystal/packages/plugins/plugin-runtime-native/macos/plugin-host.entitlements',
          '/tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app/Contents/XPCServices/CrystalPluginHost.xpc',
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
      {
        command: 'codesign',
        args: [
          '--force',
          '--sign',
          'Apple Development: Crystal',
          '--entitlements',
          expect.stringContaining('/credentials.plist'),
          '/tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app',
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
      {
        command: 'codesign',
        args: [
          '--verify',
          '--strict',
          '--test-requirement',
          '=entitlement["com.apple.security.app-sandbox"] exists',
          '/tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app/Contents/XPCServices/CrystalPluginHost.xpc',
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
      {
        command: 'codesign',
        args: [
          '--verify',
          '--deep',
          '--strict',
          '/tmp/crystal-release-app-bundles/898c3b4ab794/Crystal.app',
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
    ]);
  });

  it('points a local release build without VITE_API_URL at the dev stack', async () => {
    const steps: NativeProcessStep[] = [];
    await runNativeLifecycle('release', {
      repoRoot: '/workspace/crystal',
      credentialSigning,
      env: devStackEnv(devStack(2)),
      readFile: (path) =>
        path.endsWith('/Info.plist')
          ? '<plist><dict><key>CFBundleShortVersionString</key><string>0.1.0</string></dict></plist>'
          : JSON.stringify({ identifier: 'com.crystal.design' }),
      writeFile: () => {},
      readExecutableHeader: () =>
        new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1]),
      realpath: () => '/canonical/worktree',
      tmpDirectory: '/tmp',
      remove: () => {},
      makeDirectory: () => {},
      copy: () => {},
      run: (step) => {
        steps.push(step);
        return Promise.resolve();
      },
    });
    expect(steps[5]).toEqual({
      command: 'pnpm',
      args: ['build:frontend'],
      cwd: '/workspace/crystal/apps/native',
      env: {
        NODE_OPTIONS: '--max-old-space-size=4096',
        VITE_API_URL: 'http://localhost:3211',
        VITE_PUBLIC_APP_URL: 'http://localhost:5373',
      },
    });
  });

  it("lets the caller's Node options override the frontend heap limit", async () => {
    const steps: NativeProcessStep[] = [];
    await runNativeLifecycle('release', {
      repoRoot: '/workspace/crystal',
      credentialSigning,
      env: {
        VITE_API_URL: 'https://api.example.test',
        NODE_OPTIONS: '--max-old-space-size=8192',
      },
      readFile: (path) =>
        path.endsWith('/Info.plist')
          ? '<plist><dict><key>CFBundleShortVersionString</key><string>0.1.0</string></dict></plist>'
          : JSON.stringify({ identifier: 'com.crystal.design' }),
      writeFile: () => {},
      readExecutableHeader: () =>
        new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1]),
      realpath: () => '/canonical/worktree',
      tmpDirectory: '/tmp',
      remove: () => {},
      makeDirectory: () => {},
      copy: () => {},
      run: (step) => {
        steps.push(step);
        return Promise.resolve();
      },
    });
    expect(
      steps.find((step) => step.args.includes('build:frontend'))?.env,
    ).toEqual({
      NODE_OPTIONS: '--max-old-space-size=4096 --max-old-space-size=8192',
    });
  });

  it('describes the E2E artifact as a release build of the worktree profile', () => {
    expect(
      resolveNativeE2EArtifact('/workspace/crystal', {
        readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
        realpath: () => '/canonical/worktree',
        tmpDirectory: '/tmp',
      }),
    ).toEqual({
      profile: {
        workspaceDigest: '898c3b4ab794',
        identifier: 'com.crystal.design.dev.w898c3b4ab794',
        authScheme: 'crystal-auth-dev-898c3b4ab794',
        configOverlay: {
          identifier: 'com.crystal.design.dev.w898c3b4ab794',
        },
      },
      sourceBundlePath:
        '/workspace/crystal/apps/native/src-tauri/target/release/bundle/macos/Crystal.app',
      appBundlePath: '/tmp/crystal-e2e-app-bundles/898c3b4ab794/Crystal.app',
    });
  });

  it.each([
    { env: {}, origin: 'http://localhost:3021' },
    { env: { CRYSTAL_E2E_API_PORT: '3055' }, origin: 'http://localhost:3055' },
  ])(
    'builds the instrumented E2E frontend and local library for $origin',
    async ({ env, origin }) => {
      const steps: NativeProcessStep[] = [];
      const files: string[] = [];

      await runNativeLifecycle('e2e', {
        env,
        repoRoot: '/workspace/crystal',
        credentialSigning,
        readFile: (path) => {
          if (path.endsWith('tauri.e2e.conf.json')) {
            return JSON.stringify({ app: { withGlobalTauri: true } });
          }
          if (path.endsWith('Info.plist')) {
            return '<plist><dict><key>CFBundleIdentifier</key><string>com.crystal.design.dev.w898c3b4ab794</string></dict></plist>';
          }
          return JSON.stringify({ identifier: 'com.crystal.design' });
        },
        realpath: () => '/canonical/worktree',
        tmpDirectory: '/tmp',
        remove: (path) => files.push(`remove ${path}`),
        makeDirectory: (path) => files.push(`mkdir ${path}`),
        copy: (source, destination) =>
          files.push(`copy ${source} ${destination}`),
        run: (step) => {
          steps.push(step);
          return Promise.resolve();
        },
      });

      expect(files).toEqual([
        'remove /workspace/crystal/apps/native/src-tauri/target/release/bundle/macos/Crystal.app',
        'remove /tmp/crystal-e2e-app-bundles/898c3b4ab794/Crystal.app',
        'mkdir /tmp/crystal-e2e-app-bundles/898c3b4ab794',
        'copy /workspace/crystal/apps/native/src-tauri/target/release/bundle/macos/Crystal.app /tmp/crystal-e2e-app-bundles/898c3b4ab794/Crystal.app',
      ]);
      expect(steps.slice(0, 8)).toEqual([
        {
          command: 'pnpm',
          args: ['prepare:wasm'],
          cwd: '/workspace/crystal/apps/native',
        },
        {
          command: 'pnpm',
          args: ['--filter', '@crystal/mcp', 'build'],
          cwd: '/workspace/crystal',
        },
        {
          command: 'pnpm',
          args: [
            '--dir',
            '/workspace/crystal/.private/crystal-server/apps/server',
            'run',
            'build:local-ai',
          ],
          cwd: '/workspace/crystal',
        },
        {
          command: 'pnpm',
          args: ['prepare:local-ai'],
          cwd: '/workspace/crystal/apps/native',
        },
        {
          command: 'pnpm',
          args: ['prepare:third-party-licenses'],
          cwd: '/workspace/crystal/apps/native',
        },
        {
          command: 'pnpm',
          args: ['--filter', '@repo/render-core', 'build:font-oracle'],
          cwd: '/workspace/crystal',
        },
        {
          command: 'pnpm',
          args: ['build:e2e'],
          cwd: '/workspace/crystal/apps/native',
          env: {
            VITE_NATIVE_AUTH_SCHEME: 'crystal-auth-dev-898c3b4ab794',
            VITE_API_URL: origin,
            VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
          },
        },
        {
          command: 'cargo',
          env: { CRYSTAL_LOCAL_LIBRARY_API_URL: origin },
          args: [
            'tauri',
            'build',
            '--no-sign',
            '--features',
            'e2e-runtime',
            '--config',
            '{"app":{"withGlobalTauri":true},"identifier":"com.crystal.design.dev.w898c3b4ab794","plugins":{"deep-link":{"desktop":{"schemes":["crystal-auth-dev-898c3b4ab794"]}}}}',
          ],
          cwd: '/workspace/crystal/apps/native/src-tauri',
        },
      ]);
      expect(steps[6]?.args).not.toContain('--debug');
      expect(steps.slice(8).map(({ command }) => command)).toEqual([
        '/bin/cp',
        '/usr/bin/xattr',
        'codesign',
        'codesign',
        'codesign',
        'codesign',
      ]);
    },
  );

  it('rejects an E2E artifact whose packaged identity is stale', () => {
    const artifact = resolveNativeE2EArtifact('/workspace/crystal', {
      readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
      realpath: () => '/canonical/worktree',
      tmpDirectory: '/tmp',
    });

    expect(() =>
      assertNativeE2EArtifact(artifact, {
        readFile: () =>
          '<plist><dict><key>CFBundleIdentifier</key><string>com.crystal.old</string></dict></plist>',
      }),
    ).toThrow(/stale or belongs to another worktree/u);
    expect(() =>
      assertNativeE2EArtifact(artifact, {
        readFile: () =>
          `<plist><dict><key>CFBundleIdentifier</key><string>${artifact.profile.identifier}</string></dict></plist>`,
      }),
    ).not.toThrow();
  });

  it('accepts only one explicit native lifecycle mode', () => {
    expect(parseNativeLifecycleMode(['dev'])).toBe('dev');
    expect(parseNativeLifecycleMode(['e2e'])).toBe('e2e');
    expect(parseNativeLifecycleMode(['release'])).toBe('release');
    expect(() => parseNativeLifecycleMode([])).toThrow(
      /Expected exactly one native mode: dev, e2e, or release/u,
    );
    expect(() => parseNativeLifecycleMode(['debug'])).toThrow(
      /Expected exactly one native mode: dev, e2e, or release/u,
    );
    expect(() => parseNativeLifecycleMode(['dev', '--extra'])).toThrow(
      /Expected exactly one native mode: dev, e2e, or release/u,
    );
  });
});

it('binds the code-owned provider catalog to the actual release bundle before signing', async () => {
  const events: string[] = [];
  let resource: Record<string, unknown> | undefined;
  await runNativeLifecycle('release', {
    repoRoot: '/workspace/crystal',
    credentialSigning,
    release: { version: '1.2.3', outputDirectory: '/tmp/ticket07-release' },
    readFile: (path) =>
      path.endsWith('/Info.plist')
        ? '<plist><dict><key>CFBundleShortVersionString</key><string>1.2.3</string></dict></plist>'
        : JSON.stringify({
            identifier: 'com.crystal.design',
            version: '0.1.0',
          }),
    realpath: () => '/canonical/worktree',
    env: {},
    remove: () => {},
    makeDirectory: () => {},
    copy: () => {},
    readExecutableHeader: () =>
      new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0, 0, 1]),
    writeFile: (path, content) => {
      events.push(path);
      resource = JSON.parse(content);
    },
    run: async (step) => {
      if (step.command === 'codesign') events.push('signed');
    },
  });
  expect(resource).toMatchObject({
    schema: 1,
    appVersion: '1.2.3',
    architecture: 'x86_64',
  });
  expect(resource?.artifacts).toHaveLength(2);
  expect(events[0]).toBe(
    '/tmp/ticket07-release/Crystal.app/Contents/Resources/provider-catalog.json',
  );
  expect(events.indexOf('signed')).toBeGreaterThan(0);
});

it.each([undefined, 6])(
  'reports fixed release build boundaries and stops at a failed build (%s)',
  async (failedIndex) => {
    const messages: string[] = [];
    const phases = [
      'wasm',
      'mcp',
      'local-ai-server',
      'local-ai-resources',
      'third-party-licenses',
      'frontend',
      'native-app',
    ];
    const failure = new Error('private source path and compiler output');
    let count = 0;
    let copied = false;
    const pending = runNativeLifecycle('release', {
      repoRoot: '/workspace/crystal',
      credentialSigning,
      reportProgress: (message) => messages.push(message),
      readFile: (path) =>
        path.endsWith('/Info.plist')
          ? '<plist><dict><key>CFBundleShortVersionString</key><string>1.2.3</string></dict></plist>'
          : readNativeFile(path),
      writeFile: () => {},
      readExecutableHeader: () =>
        new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0, 0, 1]),
      realpath: () => '/canonical/worktree',
      env: {},
      remove: () => {},
      makeDirectory: () => {},
      copy: () => {
        expect(messages.at(-1)).toBe('Release step: copy-app started');
        copied = true;
      },
      run: async () => {
        if (count < phases.length) {
          expect(messages.at(-1)).toBe(
            `Release step: ${phases[count]} started`,
          );
          if (count++ === failedIndex) throw failure;
        }
      },
    });
    if (failedIndex === undefined) {
      await pending;
      expect(copied).toBe(true);
      expect(messages.slice(0, 16)).toEqual([
        'Release step: wasm started',
        'Release step: wasm finished',
        'Release step: mcp started',
        'Release step: mcp finished',
        'Release step: local-ai-server started',
        'Release step: local-ai-server finished',
        'Release step: local-ai-resources started',
        'Release step: local-ai-resources finished',
        'Release step: third-party-licenses started',
        'Release step: third-party-licenses finished',
        'Release step: frontend started',
        'Release step: frontend finished',
        'Release step: native-app started',
        'Release step: native-app finished',
        'Release step: copy-app started',
        'Release step: copy-app finished',
      ]);
    } else {
      await expect(pending).rejects.toBe(failure);
      expect(copied).toBe(false);
      expect(messages.at(-1)).toBe('Release step: native-app failed');
      expect(messages).toHaveLength(14);
    }
  },
);

it('builds and signs a hosted Preview with its own bundle, profile and callback', async () => {
  const steps: NativeProcessStep[] = [];
  const files = new Map<string, string>();
  const copy = vi.fn();
  const signing = {
    kind: 'developer-id',
    identity: 'Developer ID Application: Crystal',
  } as const;
  const authorize = vi.fn(() => ({ ...credentialSigning(), ...signing }));
  await runNativeLifecycle('release', {
    repoRoot: '/workspace/crystal',
    release: {
      variant: 'preview',
      version: '1.2.3',
      outputDirectory: '/tmp/preview',
      signing,
    },
    env: {
      VITE_API_URL: 'https://api.crystal.design',
      VITE_NATIVE_AUTH_SCHEME: 'crystal-auth',
    },
    credentialSigning: authorize,
    remove: () => {},
    makeDirectory: () => {},
    copy,
    readFile: () =>
      '<key>CFBundleShortVersionString</key><string>1.2.3</string>',
    readExecutableHeader: () =>
      new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0, 0, 1]),
    writeFile: (path, content) => files.set(path, content),
    reportProgress: () => {},
    run: async (step) => {
      steps.push(step);
    },
  });
  expect(
    steps.find((step) => step.args[0] === 'prepare:local-ai')?.args,
  ).toEqual(['prepare:local-ai', 'darwin', process.arch, 'preview']);
  const app = '/tmp/preview/Crystal Preview.app';
  expect(authorize).toHaveBeenCalledWith('com.crystal.design.preview', signing);
  expect(copy).toHaveBeenCalledWith(
    '/workspace/crystal/apps/native/src-tauri/target/release/bundle/macos/Crystal Preview.app',
    app,
  );
  expect(
    steps.find((step) => step.args.includes('build:frontend'))?.env,
  ).toMatchObject({
    VITE_NATIVE_AUTH_SCHEME: 'crystal-auth-dev-preview',
    VITE_CRYSTAL_PREVIEW: 'true',
  });
  const cargo = steps.find((step) => step.command === 'cargo')!;
  expect(cargo.env).toMatchObject({
    CRYSTAL_SIGNED_UPDATES: '0',
    CRYSTAL_LOCAL_LIBRARY_API_URL: 'https://api.crystal.design',
  });
  expect(cargo.args[cargo.args.indexOf('--features') + 1]).toBe(
    'release-preview',
  );
  const config = JSON.parse(cargo.args[cargo.args.indexOf('--config') + 1]!);
  expect(config).toEqual({
    version: '1.2.3',
    productName: 'Crystal Preview',
    identifier: 'com.crystal.design.preview',
    plugins: {
      'deep-link': { desktop: { schemes: ['crystal-auth-dev-preview'] } },
      updater: null,
    },
    bundle: {
      createUpdaterArtifacts: false,
      macOS: { infoPlist: '/tmp/preview/Info.plist' },
    },
  });
  const plist = files.get(config.bundle.macOS.infoPlist);
  expect(plist).toContain('<string>Crystal Preview</string>');
  expect(plist).toContain('<string>crystal-auth-dev-preview</string>');
  expect(plist).not.toContain('<string>crystal-auth</string>');
  expect(files.has(`${app}/Contents/Resources/provider-catalog.json`)).toBe(
    true,
  );
  expect(steps).toContainEqual(
    expect.objectContaining({
      command: 'codesign',
      args: expect.arrayContaining(['--sign', signing.identity, app]),
    }),
  );
});
