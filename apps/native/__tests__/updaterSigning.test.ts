import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { signUpdaterArchive } from '../scripts/release/updaterSigning';
import type { NativeProcessStep } from '../scripts/build/native';

it('signs, verifies with the app public key, then retains a deterministic signature', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-signing-test-'));
  const archive = join(root, 'Crystal.app.tar.gz');
  const key = Buffer.from('public key fixture').toString('base64');
  const signature = Buffer.from('signature fixture').toString('base64');
  const steps: NativeProcessStep[] = [];
  try {
    await writeFile(archive, 'archive');
    await signUpdaterArchive({
      archive,
      publicKey: key,
      appVersion: '1.0.20',
      run: async (step) => {
        steps.push(step);
        if (step.command === 'cargo')
          await writeFile(`${archive}.sig`, signature);
        if (step.command === 'minisign') {
          expect(
            await readFile(step.args[step.args.indexOf('-p') + 1]!, 'utf8'),
          ).toBe('public key fixture');
          expect(
            await readFile(step.args[step.args.indexOf('-x') + 1]!, 'utf8'),
          ).toBe('signature fixture');
          expect(step.args[step.args.indexOf('-m') + 1]).toBe(archive);
        }
      },
    });
    expect(steps[0]?.args).toEqual([
      'tauri',
      'signer',
      'sign',
      '--app-version',
      '1.0.20',
      archive,
    ]);
    expect(steps.map((step) => step.command)).toEqual(['cargo', 'minisign']);
    expect(await readFile(`${archive}.sig`, 'utf8')).toBe(`${signature}\n`);
    await expect(readdir(steps[0]!.cwd)).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('fails packaging when the signer uses a different key and cleans its temporary files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-signing-test-'));
  const archive = join(root, 'Crystal.app.tar.gz');
  let directory = '';
  try {
    await writeFile(archive, 'archive');
    await expect(
      signUpdaterArchive({
        archive,
        publicKey: Buffer.from('key').toString('base64'),
        run: async (step) => {
          directory = step.cwd;
          if (step.command === 'cargo')
            await writeFile(
              `${archive}.sig`,
              Buffer.from('signature').toString('base64'),
            );
          else throw new Error('signature verification failed');
        },
      }),
    ).rejects.toThrow('signature verification failed');
    await expect(readdir(directory)).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('rejects malformed public keys before invoking signing tools', async () => {
  let called = false;
  await expect(
    signUpdaterArchive({
      archive: '/unused',
      publicKey: 'invalid key',
      run: async () => {
        called = true;
      },
    }),
  ).rejects.toThrow('base64');
  expect(called).toBe(false);
});
