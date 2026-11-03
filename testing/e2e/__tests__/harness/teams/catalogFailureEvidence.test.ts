import assert from 'node:assert/strict';
import test from 'node:test';
import { captureTeamsCatalogFailure } from '../../../harness/teams/catalog.ts';

test('catalog failure evidence retains the original scenario failure when its browser read fails', async () => {
  let screenshots = 0;
  const driver = {
    async execute() {
      throw new Error('Load failed');
    },
    async saveScreenshot() {
      screenshots++;
    },
  };
  await assert.doesNotReject(
    captureTeamsCatalogFailure(
      driver as unknown as WebdriverIO.Browser,
      'https://api.example.test',
      { kind: 'project', id: 'fixture-project' },
      'fixture-read-failed',
    ),
  );
  assert.equal(screenshots, 1);
});

test('catalog failure evidence retains the original scenario failure when its screenshot fails', async () => {
  const driver = {
    async execute() {
      return { sessionStatus: 403 };
    },
    async saveScreenshot() {
      throw new Error('Screenshot unavailable');
    },
  };
  await assert.doesNotReject(
    captureTeamsCatalogFailure(
      driver as unknown as WebdriverIO.Browser,
      'https://api.example.test',
      { kind: 'project', id: 'fixture-project' },
      'fixture-screenshot-failed',
    ),
  );
});
