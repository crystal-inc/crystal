import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installedWorker } from '../src/installedWorker';

const DIGEST = 'sha256:' + 'a'.repeat(64);
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'crystal-installed-worker-'));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

async function revision(
  platform: NodeJS.Platform,
  target: { targetPlatform?: string; targetArch?: string },
) {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
  await writeFile(
    join(directory, 'manifest.json'),
    JSON.stringify({
      protocolVersion: 1,
      ...target,
      assets: { 'mcp-worker.mjs': DIGEST },
    }),
  );
  return installedWorker(directory).revision();
}

test.each(['darwin', 'linux', 'win32'] as const)(
  'on %s a worker built for this computer is the installed one',
  async (platform) => {
    expect(
      await revision(platform, {
        targetPlatform: platform,
        targetArch: process.arch,
      }),
    ).toBe(DIGEST);
  },
);

test('a worker built for another system or CPU is not picked up', async () => {
  expect(
    await revision('linux', {
      targetPlatform: 'win32',
      targetArch: process.arch,
    }),
  ).toBeUndefined();
  expect(
    await revision('linux', { targetPlatform: 'linux', targetArch: 'other' }),
  ).toBeUndefined();
});

test('a manifest without a platform is a released Mac build', async () => {
  expect(await revision('darwin', {})).toBe(DIGEST);
  expect(await revision('linux', {})).toBeUndefined();
});
