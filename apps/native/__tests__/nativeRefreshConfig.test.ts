import { expect, it } from 'vitest';
import { devStack, devStackEnv } from '../../../scripts/dev-stack.ts';
import {
  runNativeLifecycle,
  type NativeLifecycleMode,
  type NativeProcessStep,
} from '../scripts/build/native.ts';

it.each([
  ['dev', undefined, 'http://localhost:3211'],
  ['dev', 'https://api.fixture.test', 'https://api.fixture.test'],
  ['release', undefined, 'http://localhost:3211'],
  ['release', 'https://api.fixture.test', 'https://api.fixture.test'],
  ['e2e', undefined, 'http://localhost:3211'],
] satisfies [NativeLifecycleMode, string | undefined, string][])(
  'embeds the trusted API origin for %s (%s)',
  async (mode, api, expected) => {
    const steps: NativeProcessStep[] = [];
    await runNativeLifecycle(mode, {
      repoRoot: '/workspace/crystal',
      env: {
        ...devStackEnv(devStack(2)),
        ...(api ? { VITE_API_URL: api } : {}),
      },
      readFile: (path) =>
        path.endsWith('Info.plist')
          ? '<plist><dict><key>CFBundleIdentifier</key><string>com.crystal.design.dev.w898c3b4ab794</string><key>CFBundleShortVersionString</key><string>0.1.0</string></dict></plist>'
          : path.endsWith('index.html')
            ? '<html><head></head><body><script type="module" src="/src/main.tsx"></script></body></html>'
            : JSON.stringify({ identifier: 'com.crystal.design' }),
      realpath: () => '/canonical/worktree',
      tmpDirectory: '/tmp',
      signingIdentities: () => '1) FIXTURE "Crystal Local Development"',
      worktreeLabel: () => 'fixture',
      uniqueId: () => 'fixture',
      refreshLocalAiManifest: async () => {},
      waitForDevServer: async () => {},
      readExecutableHeader: () =>
        new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1]),
      exists: () => false,
      remove: () => {},
      makeDirectory: () => {},
      copy: () => {},
      rename: () => {},
      writeFile: () => {},
      run: async (step) => {
        steps.push(step);
      },
    });
    const cargo = steps.find((step) => step.command === 'cargo');
    const configIndex = cargo?.args.indexOf('--config') ?? -1;
    const overlay =
      configIndex >= 0 ? JSON.parse(cargo!.args[configIndex + 1]) : {};
    expect(overlay.plugins?.['crystal-credentials']).toEqual({
      apiOrigin: expected,
    });
  },
);
