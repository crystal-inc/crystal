import { afterEach, expect, it, vi } from 'vitest';
import { distributeMacos } from '../scripts/release/distributeMacos';

const tools = vi.hoisted(() => ({
  run: vi.fn(),
  lifecycle: vi.fn(),
  dmg: vi.fn(),
  notary: vi.fn(),
  archive: vi.fn(),
  sign: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
  nodeRuntime: vi.fn(),
}));
vi.mock('node:child_process', () => ({ execFileSync: () => 'a'.repeat(40) }));
vi.mock('node:fs/promises', () => ({
  mkdir: async () => {},
  mkdtemp: async () => '/private/staging',
  readFile: async (path: string) =>
    path.endsWith('tauri.conf.json')
      ? JSON.stringify({
          plugins: { updater: { pubkey: 'fixture-public-key' } },
        })
      : '<string>com.crystal.design</string><string>1.2.3</string>',
  writeFile: tools.write,
  rm: tools.remove,
}));
vi.mock('../scripts/build/native.ts', () => ({
  runNativeLifecycle: tools.lifecycle,
  runNativeProcess: tools.run,
}));
vi.mock('../scripts/release/buildMacosDmg.ts', () => ({
  buildMacosDmg: tools.dmg,
}));
vi.mock('../scripts/release/notarizeMacosArtifact.ts', () => ({
  notarizeAndStapleMacosArtifact: tools.notary,
}));
vi.mock('../scripts/release/createMacosUpdaterArchive.ts', () => ({
  createMacosUpdaterArchive: tools.archive,
}));
vi.mock('../scripts/release/updaterSigning.ts', () => ({
  signUpdaterArchive: tools.sign,
}));
vi.mock('../scripts/build/nodeRuntime.ts', () => ({
  verifyPublishedNodeRuntime: tools.nodeRuntime,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.runIf(process.platform === 'darwin').each([false, true])(
  'announces final packaging steps before execution and stops before packaging without a published Node runtime (%s)',
  async (failRuntime) => {
    for (const [key, value] of Object.entries({
      CRYSTAL_RELEASE_VERSION: '1.2.3',
      CRYSTAL_RELEASE_OUTPUT: '/private/output',
      APPLE_SIGNING_IDENTITY: 'Developer ID Application: fixture',
      APPLE_ID: 'fixture-person',
      APPLE_PASSWORD: 'fixture-secret',
      APPLE_TEAM_ID: 'fixture-team',
      TAURI_SIGNING_PRIVATE_KEY: 'fixture-key',
    }))
      vi.stubEnv(key, value);
    const messages: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((message: string) => {
      messages.push(message);
    });
    const phases = [
      'notarization-archive',
      'gatekeeper',
      'sign-dmg',
      'verify-app',
    ];
    const failure = new Error('private runtime path and child output');
    let index = 0;
    tools.run.mockImplementation(async () => {
      expect(messages.at(-1)).toBe(`Release step: ${phases[index++]} started`);
    });
    tools.nodeRuntime.mockImplementation(async (arch: string) => {
      expect(arch).toBe(process.arch === 'arm64' ? 'arm64' : 'x64');
      expect(messages.at(-1)).toBe('Release step: node-runtime started');
      if (failRuntime) throw failure;
    });
    for (const [tool, phase] of [
      [tools.archive, 'updater-archive'],
      [tools.sign, 'updater-sign'],
      [tools.write, 'release-metadata'],
      [tools.remove, 'cleanup'],
    ] as const) {
      tool.mockImplementation(async () => {
        expect(messages.at(-1)).toBe(`Release step: ${phase} started`);
      });
    }
    const release = distributeMacos({
      appSigning: 'developer-id',
      updaterSigning: 'signed',
    });
    if (failRuntime) {
      await expect(release).rejects.toBe(failure);
      expect(messages).toEqual([
        'Release step: node-runtime started',
        'Release step: node-runtime failed',
        'Release step: cleanup started',
        'Release step: cleanup finished',
      ]);
      expect(tools.lifecycle).not.toHaveBeenCalled();
      expect(tools.run).not.toHaveBeenCalled();
      expect(tools.archive).not.toHaveBeenCalled();
      expect(tools.sign).not.toHaveBeenCalled();
      expect(tools.write).not.toHaveBeenCalled();
      return;
    }
    await release;
    expect(messages).toEqual([
      'Release step: node-runtime started',
      'Release step: node-runtime finished',
      'Release step: notarization-archive started',
      'Release step: notarization-archive finished',
      'Release step: gatekeeper started',
      'Release step: gatekeeper finished',
      'Release step: sign-dmg started',
      'Release step: sign-dmg finished',
      'Release step: verify-app started',
      'Release step: verify-app finished',
      'Release step: updater-archive started',
      'Release step: updater-archive finished',
      'Release step: updater-sign started',
      'Release step: updater-sign finished',
      'Release step: release-metadata started',
      'Release step: release-metadata finished',
      'Release step: cleanup started',
      'Release step: cleanup finished',
    ]);
  },
);
