import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';
import { unzipSync } from 'fflate';

import {
  createFileTransport,
  inputDocumentPath,
} from '../../../harness/core/files.ts';
import {
  CapabilityUnavailableError,
  IOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  IOS_APPIUM_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';

test('web file import uses the registered upload adapter', async () => {
  const values: string[] = [];
  _setGlobal(
    'browser',
    {
      // The upload sends a zip holding the one file, as WebDriver expects.
      async file(archive: string) {
        const entries = unzipSync(Buffer.from(archive, 'base64'));
        assert.deepEqual(Object.keys(entries), ['round-trip.crystal']);
        assert.deepEqual(
          Buffer.from(entries['round-trip.crystal']!),
          await readFile(inputDocumentPath('round-trip.crystal')),
        );
        return 'remote://round-trip.crystal';
      },
      async $() {
        return {
          async addValue(value: string) {
            values.push(value);
          },
        };
      },
    },
    false,
  );

  await createFileTransport(WEB_TARGET, WEB_CHROMIUM_PROFILE).importDocument(
    'round-trip.crystal',
  );
  assert.deepEqual(values, ['remote://round-trip.crystal']);
});

test('a target without file-import capability fails before choosing an OS fallback', async () => {
  _setGlobal('browser', {}, false);

  await assert.rejects(
    createFileTransport(IOS_TARGET, IOS_APPIUM_PROFILE).importDocument(
      'clean-import.fig',
    ),
    (error: unknown) =>
      error instanceof CapabilityUnavailableError &&
      error.capability === 'fileImport' &&
      error.targetId === IOS_TARGET.id,
  );
});

test('the round-trip .crystal id resolves to a committed zip container', async () => {
  const bytes = await readFile(inputDocumentPath('round-trip.crystal'));
  // A `.crystal` file is a zip: the local file header signature `PK\x03\x04`.
  assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
});
