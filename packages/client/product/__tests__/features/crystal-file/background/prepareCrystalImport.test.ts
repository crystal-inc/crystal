import { describe, expect, it } from 'vitest';
import {
  diff,
  emptyDocument,
  MAX_ENTRY_BYTES,
  parse,
  planAssetRestore,
  unpack,
} from '@repo/crystal-format';
import { prepareCrystalImportInBackground } from '@/features/crystal-file/background/prepareCrystalImportInBackground';
import { CrystalImportError } from '@/features/crystal-file/crystalImportReport';
import { BACKGROUND_TASKS } from '@/shared/background/backgroundTaskRegistry';
import { createBackgroundTaskRunner } from '@/shared/background/runBackgroundTask';
import { startFakeBackgroundWorker } from '../../../shared/background/_fakeBackgroundWorker';
import { claimZipEntrySize, seededBundleBytes } from '../_crystalFixtures';

const fakeWorkerRunner = () =>
  createBackgroundTaskRunner({
    start: () => startFakeBackgroundWorker(BACKGROUND_TASKS),
  });

const bufferOf = (bytes: Uint8Array): ArrayBuffer =>
  bytes.slice().buffer as ArrayBuffer;

describe('preparing a .crystal import in the background', () => {
  it('refuses a container whose entry is over the size limit as too large', async () => {
    const bytes = claimZipEntrySize(
      await seededBundleBytes(),
      'design.crystal',
      MAX_ENTRY_BYTES + 1,
    );
    const runner = fakeWorkerRunner();
    await expect(
      prepareCrystalImportInBackground(bufferOf(bytes), { runner }),
    ).rejects.toMatchObject({ name: 'CrystalImportError', code: 'too-large' });
    runner.dispose();
  });

  it('answers the patch from an empty document and the bundle, as reading it here would, across a worker boundary', async () => {
    const bytes = await seededBundleBytes();
    const unpacked = unpack(bytes);
    if (!unpacked.ok) throw new Error(unpacked.error);
    const parsed = parse(unpacked.bundle.text, { mode: 'strict' });
    if (!parsed.ok) throw new Error('the fixture parses');

    const runner = fakeWorkerRunner();
    const input = bufferOf(bytes);
    const prepared = await prepareCrystalImportInBackground(input, { runner });
    runner.dispose();
    expect(input.byteLength).toBe(0);
    expect(prepared.patchFromEmpty).toStrictEqual(
      diff(emptyDocument(), parsed.doc),
    );
    expect(prepared.assets).toStrictEqual(
      planAssetRestore(unpacked.bundle.images, parsed.doc),
    );
    expect(prepared.images).toEqual(unpacked.bundle.images);
    expect(prepared.fonts).toEqual(unpacked.bundle.fonts);
  });

  it('rebuilds a refused file as the error the import throws', async () => {
    const runner = fakeWorkerRunner();
    const failure = prepareCrystalImportInBackground(
      bufferOf(new Uint8Array([1, 2, 3, 4])),
      { runner },
    );
    await expect(failure).rejects.toBeInstanceOf(CrystalImportError);
    await expect(failure).rejects.toMatchObject({ code: 'container' });
    runner.dispose();
  });
});
