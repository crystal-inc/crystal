import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { NativeProcessStep } from '../build/native.ts';

const encodedTextSchema = z
  .string()
  .min(1)
  .max(8192)
  .refine(
    (value) => Buffer.from(value, 'base64').toString('base64') === value,
    'Signing material must be canonical base64',
  );

/** Check the produced signature with the same public key shipped in the app. */
export async function signUpdaterArchive(
  input: Readonly<{
    archive: string;
    publicKey: string;
    appVersion?: string;
    run: (step: NativeProcessStep) => Promise<void>;
  }>,
): Promise<void> {
  const publicKey = encodedTextSchema.parse(input.publicKey);
  const directory = await mkdtemp(join(tmpdir(), 'crystal-updater-signing-'));
  try {
    await input.run({
      command: 'cargo',
      args: [
        'tauri',
        'signer',
        'sign',
        ...(input.appVersion ? ['--app-version', input.appVersion] : []),
        input.archive,
      ],
      cwd: directory,
    });
    const signaturePath = `${input.archive}.sig`;
    const signature = encodedTextSchema.parse(
      (await readFile(signaturePath, 'utf8')).trim(),
    );
    const keyFile = join(directory, 'public.key');
    const signatureFile = join(directory, 'signature.minisig');
    await writeFile(keyFile, Buffer.from(publicKey, 'base64'));
    await writeFile(signatureFile, Buffer.from(signature, 'base64'));
    await input.run({
      command: 'minisign',
      args: [
        '-V',
        '-q',
        '-m',
        input.archive,
        '-p',
        keyFile,
        '-x',
        signatureFile,
      ],
      cwd: directory,
    });
    // One deterministic representation is retained unchanged across channel promotions.
    await writeFile(signaturePath, `${signature}\n`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
