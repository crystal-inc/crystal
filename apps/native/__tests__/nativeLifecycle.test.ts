import { describe, expect, it } from 'vitest';

import {
  assertNativeE2EArtifact,
  createNativeWorktreeProfile,
  parseNativeLifecycleMode,
  resolveNativeE2EArtifact,
  runNativeLifecycle,
  type NativeProcessStep,
} from '../scripts/native.ts';

describe('native lifecycle', () => {
  it('derives one worktree profile shared by dev and E2E', () => {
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

  it('runs native dev with the shared worktree identity', async () => {
    const steps: NativeProcessStep[] = [];
    const files: string[] = [];

    await runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
      realpath: () => '/canonical/worktree',
      tmpDirectory: '/tmp',
      signingIdentities: () => '1) ABCDEF "Crystal Local Development"',
      uniqueId: () => 'test-install',
      exists: () => true,
      remove: (path) => files.push(`remove ${path}`),
      makeDirectory: (path) => files.push(`mkdir ${path}`),
      writeFile: (path, content) => files.push(`write ${path}: ${content}`),
      copy: (source, destination) => files.push(`copy ${source} ${destination}`),
      rename: (source, destination) => files.push(`rename ${source} ${destination}`),
      run: (step) => {
        steps.push(step);
        return Promise.resolve();
      },
    });

    expect(steps.slice(0, 3)).toEqual([
      { command: 'pnpm', args: ['prepare:wasm'], cwd: '/workspace/crystal/apps/native' },
      {
        command: 'pnpm', args: ['build:frontend'], cwd: '/workspace/crystal/apps/native',
        env: {
          VITE_API_URL: 'http://localhost:3011',
          VITE_NATIVE_AUTH_SCHEME: 'crystal-auth-dev-898c3b4ab794',
          VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
        },
      },
      {
        command: 'cargo',
        args: [
          'tauri', 'build', '--debug', '--no-sign', '--config',
          JSON.stringify({
            identifier: 'com.crystal.design.dev.w898c3b4ab794',
            build: { devUrl: null },
            bundle: { macOS: { infoPlist: '/tmp/crystal-dev-app-bundles/898c3b4ab794/Info.plist' } },
            plugins: { 'deep-link': { desktop: { schemes: ['crystal-auth-dev-898c3b4ab794'] } } },
          }),
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
    ]);
    expect(files).toContainEqual(expect.stringContaining('<string>crystal-auth-dev-898c3b4ab794</string>'));
    expect(files).toContain('copy /workspace/crystal/apps/native/src-tauri/target/debug/bundle/macos/Crystal.app /Applications/.Crystal Dev 898c3b4ab794.test-install.staging.app');
    expect(files).toContain('rename /Applications/Crystal Dev 898c3b4ab794.app /Applications/.Crystal Dev 898c3b4ab794.test-install.backup.app');
    expect(files).toContain('rename /Applications/.Crystal Dev 898c3b4ab794.test-install.staging.app /Applications/Crystal Dev 898c3b4ab794.app');
    expect(steps).toContainEqual({
      command: 'swift',
      args: ['/workspace/crystal/apps/native/scripts/quit-worktree-app.swift', 'com.crystal.design.dev.w898c3b4ab794'],
      cwd: '/workspace/crystal/apps/native/src-tauri',
    });
    expect(steps).toContainEqual({
      command: 'codesign',
      args: ['--force', '--sign', 'Crystal Local Development', '/Applications/.Crystal Dev 898c3b4ab794.test-install.staging.app'],
      cwd: '/workspace/crystal/apps/native/src-tauri',
    });
    expect(steps.at(-1)).toEqual({
      command: 'open', args: ['-W', '/Applications/Crystal Dev 898c3b4ab794.app'],
      cwd: '/workspace/crystal/apps/native/src-tauri',
    });
  });

  it('keeps the installed app when the staged signature fails', async () => {
    const files: string[] = [];
    const steps: string[] = [];
    await expect(runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
      realpath: () => '/canonical/worktree',
      signingIdentities: () => '1) ABCDEF "Crystal Local Development"',
      uniqueId: () => 'failed-signature',
      remove: (path) => files.push(`remove ${path}`),
      makeDirectory: () => {},
      writeFile: () => {},
      copy: (source, destination) => files.push(`copy ${source} ${destination}`),
      rename: (source, destination) => files.push(`rename ${source} ${destination}`),
      run: (step) => {
        steps.push(step.command);
        if (step.command === 'codesign') return Promise.reject(new Error('signing failed'));
        return Promise.resolve();
      },
    })).rejects.toThrow('signing failed');
    expect(files.some((event) => event.includes('remove /Applications/Crystal Dev'))).toBe(false);
    expect(files.some((event) => event.startsWith('rename '))).toBe(false);
    expect(steps).not.toContain('swift');
  });

  it('restores the previous app if promotion fails', async () => {
    const files: string[] = [];
    const app = '/Applications/Crystal Dev 898c3b4ab794.app';
    const backup = '/Applications/.Crystal Dev 898c3b4ab794.failed-promotion.backup.app';
    await expect(runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
      realpath: () => '/canonical/worktree',
      signingIdentities: () => '1) ABCDEF "Crystal Local Development"',
      uniqueId: () => 'failed-promotion',
      exists: () => true,
      remove: (path) => files.push(`remove ${path}`),
      makeDirectory: () => {},
      writeFile: () => {},
      copy: () => {},
      rename: (source, destination) => {
        files.push(`rename ${source} ${destination}`);
        if (source.endsWith('.staging.app')) throw new Error('promotion failed');
      },
      run: () => Promise.resolve(),
    })).rejects.toThrow('promotion failed');
    expect(files).toContain(`rename ${app} ${backup}`);
    expect(files).toContain(`rename ${backup} ${app}`);
    expect(files).not.toContain(`remove ${backup}`);
  });

  it('requires a stable signing identity before building the dev app', async () => {
    const steps: NativeProcessStep[] = [];
    await expect(runNativeLifecycle('dev', {
      repoRoot: '/workspace/crystal',
      readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
      realpath: () => '/canonical/worktree',
      signingIdentities: () => '0 valid identities found',
      makeDirectory: () => {},
      writeFile: () => {},
      run: (step) => { steps.push(step); return Promise.resolve(); },
    })).rejects.toThrow('Create the Crystal Local Development code-signing certificate');
    expect(steps).toEqual([]);
  });

  it('builds the product release without E2E overrides and signs it inside-out', async () => {
    const steps: NativeProcessStep[] = [];
    const files: string[] = [];

    await runNativeLifecycle('release', {
      repoRoot: '/workspace/crystal',
      readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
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
        args: ['build:frontend'],
        cwd: '/workspace/crystal/apps/native',
      },
      {
        command: 'cargo',
        args: ['tauri', 'build', '--no-sign'],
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
          '-',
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
          '-',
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

  it('describes the E2E artifact as a release build of the shared worktree profile', () => {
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

  it('builds E2E from release with only the explicit test instrumentation', async () => {
    const steps: NativeProcessStep[] = [];
    const files: string[] = [];

    await runNativeLifecycle('e2e', {
      repoRoot: '/workspace/crystal',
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
    expect(steps.slice(0, 4)).toEqual([
      {
        command: 'pnpm',
        args: ['prepare:wasm'],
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
      },
      {
        command: 'cargo',
        args: [
          'tauri',
          'build',
          '--no-sign',
          '--features',
          'e2e-runtime',
          '--config',
          '{"app":{"withGlobalTauri":true},"identifier":"com.crystal.design.dev.w898c3b4ab794"}',
        ],
        cwd: '/workspace/crystal/apps/native/src-tauri',
      },
    ]);
    expect(steps[3]?.args).not.toContain('--debug');
    expect(steps.slice(4).map(({ command }) => command)).toEqual([
      '/usr/bin/xattr',
      'codesign',
      'codesign',
      'codesign',
      'codesign',
    ]);
  });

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
