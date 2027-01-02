import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
  previewPlist: vi.fn(),
}));
vi.mock('node:child_process', () => ({
  execFileSync: (command: string, args: string[]) =>
    command === 'git' ? 'a'.repeat(40) : tools.previewPlist(command, args),
}));
vi.mock('node:fs/promises', () => ({
  mkdir: async () => {},
  mkdtemp: async () => '/private/staging',
  readFile: async (path: string) =>
    path.endsWith('tauri.conf.json')
      ? JSON.stringify({
          plugins: { updater: { pubkey: 'fixture-public-key' } },
        })
      : `<key>CFBundleIdentifier</key><string>${path.includes('/Crystal Preview.app/') ? 'com.crystal.design.preview' : 'com.crystal.design'}</string>
          <key>CFBundleShortVersionString</key><string>1.2.3</string>
          <key>CFBundleVersion</key><string>2.0.4</string>`,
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

// CI exports the Nightly identity before running this suite. Each fixture
// must explicitly opt into the identity and credentials it exercises.
beforeEach(() => {
  for (const name of [
    'CRYSTAL_RELEASE_VARIANT',
    'CRYSTAL_RELEASE_BUILD_ID',
    'CRYSTAL_RELEASE_BUILD_NUMBER',
    'CRYSTAL_RELEASE_BUILD_DATE',
    'CRYSTAL_RELEASE_NIGHTLY_NUMBER',
    'CRYSTAL_RELEASE_DECISION_PUBLIC_KEY',
    'CRYSTAL_RELEASE_DECISION_PRIVATE_KEY',
    'CRYSTAL_SIGNED_UPDATES',
    'TAURI_SIGNING_PRIVATE_KEY',
    'TAURI_SIGNING_PRIVATE_KEY_PATH',
    'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
  ])
    vi.stubEnv(name, undefined);
});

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

it.runIf(process.platform === 'darwin')(
  'binds channel metadata and the updater signature to the packaged build',
  async () => {
    for (const [key, value] of Object.entries({
      CRYSTAL_RELEASE_VERSION: '1.2.3',
      CRYSTAL_RELEASE_OUTPUT: '/private/output',
      CRYSTAL_RELEASE_BUILD_ID: '5004',
      CRYSTAL_RELEASE_NIGHTLY_NUMBER: '1',
      CRYSTAL_RELEASE_BUILD_NUMBER: '4',
      CRYSTAL_RELEASE_BUILD_DATE: '20270103',
      CRYSTAL_RELEASE_DECISION_PUBLIC_KEY: Buffer.alloc(32, 7).toString(
        'base64',
      ),
      TAURI_SIGNING_PRIVATE_KEY: 'test',
    }))
      vi.stubEnv(key, value);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const options = { appSigning: 'adhoc', updaterSigning: 'signed' } as const;
    await distributeMacos(options);
    expect(tools.lifecycle).toHaveBeenCalledWith(
      'release',
      expect.objectContaining({
        release: expect.objectContaining({
          version: '1.2.3',
          bundleVersion: '2.0.4',
        }),
      }),
    );
    expect(tools.sign).toHaveBeenCalledWith(
      expect.objectContaining({ appVersion: '1.2.3' }),
    );
    expect(JSON.parse(tools.write.mock.calls[0]![1])).toMatchObject({
      buildId: '5004',
      buildNumber: 4,
      nightlyNumber: 1,
      buildDate: '20270103',
      version: '1.2.3',
    });
    vi.stubEnv('CRYSTAL_RELEASE_BUILD_NUMBER', '5');
    await expect(distributeMacos(options)).rejects.toThrow(
      'Unexpected release bundle version',
    );
    expect(tools.sign).toHaveBeenCalledTimes(1);
  },
);

function configurePreview() {
  for (const [key, value] of Object.entries({
    CRYSTAL_RELEASE_VARIANT: 'preview',
    CRYSTAL_RELEASE_VERSION: '1.2.3',
    CRYSTAL_RELEASE_OUTPUT: '/private/output',
    APPLE_SIGNING_IDENTITY: 'Developer ID Application: fixture',
    APPLE_ID: 'fixture-person',
    APPLE_PASSWORD: 'fixture-secret',
    APPLE_TEAM_ID: 'fixture-team',
  }))
    vi.stubEnv(key, value);
  vi.spyOn(console, 'log').mockImplementation(() => {});
}

const previewOptions = {
  appSigning: 'developer-id',
  updaterSigning: 'unsigned',
} as const;

it.runIf(process.platform === 'darwin')(
  'notarizes only the Preview app and installer and records their separate identity',
  async () => {
    configurePreview();
    const app = '/private/staging/Crystal Preview.app';
    const architecture = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
    const output = `/private/output/Crystal_Preview_1.2.3_darwin-${architecture}.dmg`;
    tools.previewPlist.mockReturnValue(
      JSON.stringify({
        CFBundleName: 'Crystal Preview',
        CFBundleDisplayName: 'Crystal Preview',
        CFBundleURLTypes: [
          { CFBundleURLSchemes: ['crystal-auth-dev-preview'] },
        ],
      }),
    );
    await distributeMacos(previewOptions);
    expect(tools.lifecycle).toHaveBeenCalledWith(
      'release',
      expect.objectContaining({
        release: expect.objectContaining({
          variant: 'preview',
          signing: {
            kind: 'developer-id',
            identity: 'Developer ID Application: fixture',
          },
        }),
      }),
    );
    expect(tools.previewPlist).toHaveBeenCalledWith(
      '/usr/bin/plutil',
      expect.arrayContaining([`${app}/Contents/Info.plist`]),
    );
    expect(tools.dmg).toHaveBeenCalledWith(
      expect.objectContaining({ app, output }),
    );
    expect(tools.notary.mock.calls.map(([input]) => input.staplePath)).toEqual([
      app,
      output,
    ]);
    expect(tools.sign).not.toHaveBeenCalled();
    expect(tools.archive).not.toHaveBeenCalled();
    expect(tools.write).toHaveBeenCalledTimes(1);
    expect(tools.write.mock.calls[0]![0]).toBe(
      `/private/output/build-${architecture}.json`,
    );
    expect(JSON.parse(tools.write.mock.calls[0]![1])).toEqual({
      ...previewOptions,
      version: '1.2.3',
      architecture,
      commit: 'a'.repeat(40),
      variant: 'preview',
      identifier: 'com.crystal.design.preview',
    });
  },
);

it.runIf(process.platform === 'darwin')(
  'rejects a Preview app that also claims the production auth callback',
  async () => {
    configurePreview();
    tools.previewPlist.mockReturnValue(
      JSON.stringify({
        CFBundleName: 'Crystal Preview',
        CFBundleDisplayName: 'Crystal Preview',
        CFBundleURLTypes: [
          { CFBundleURLSchemes: ['crystal-auth-dev-preview', 'crystal-auth'] },
        ],
      }),
    );
    await expect(distributeMacos(previewOptions)).rejects.toThrow(
      'URL registration',
    );
    expect(tools.notary).not.toHaveBeenCalled();
    expect(tools.dmg).not.toHaveBeenCalled();
  },
);

it.runIf(process.platform === 'darwin').each([
  { name: 'ad hoc', options: { appSigning: 'adhoc' } },
  { name: 'signed updater', options: { updaterSigning: 'signed' } },
  { name: 'updater key', env: { TAURI_SIGNING_PRIVATE_KEY: 'test' } },
  {
    name: 'updater key file',
    env: { TAURI_SIGNING_PRIVATE_KEY_PATH: 'fixture' },
  },
  {
    name: 'decision signing key',
    env: { CRYSTAL_RELEASE_DECISION_PRIVATE_KEY: 'test' },
  },
  {
    name: 'channel build',
    env: {
      CRYSTAL_RELEASE_BUILD_ID: '5004',
      CRYSTAL_RELEASE_NIGHTLY_NUMBER: '1',
      CRYSTAL_RELEASE_BUILD_NUMBER: '4',
      CRYSTAL_RELEASE_BUILD_DATE: '20270103',
      CRYSTAL_RELEASE_DECISION_PUBLIC_KEY: Buffer.alloc(32, 7).toString(
        'base64',
      ),
    },
  },
  { name: 'misspelled variant', env: { CRYSTAL_RELEASE_VARIANT: 'preveiw' } },
] as const)('rejects $name before starting a Preview build', async (input) => {
  configurePreview();
  if ('env' in input)
    for (const [key, value] of Object.entries(input.env))
      vi.stubEnv(key, value);
  await expect(
    distributeMacos({
      ...previewOptions,
      ...('options' in input ? input.options : {}),
    }),
  ).rejects.toThrow();
  expect(tools.nodeRuntime).not.toHaveBeenCalled();
  expect(tools.lifecycle).not.toHaveBeenCalled();
});
