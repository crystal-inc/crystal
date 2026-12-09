import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  createExecutionContext,
  createExecutionProfile,
  executionArtifactRoot,
  resolveRunId,
} from '../../config/executionProfile.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET, WEB_TARGET } from '../../harness/core/runtime/target.ts';

test('artifact identity includes execution while visual identity includes only pixel-affecting conditions', () => {
  const base = {
    target: WEB_TARGET,
    automationProfile: WEB_CHROMIUM_PROFILE,
    deviceName: 'Chromium',
    osVersion: '18.5',
    viewport: { width: 1024, height: 1366 },
    devicePixelRatio: 2,
    locale: 'en-US',
    theme: 'light' as const,
    execution: 'local' as const,
  };
  const profiles = [
    createExecutionProfile(base),
    createExecutionProfile({ ...base, deviceName: 'iPad Air 11' }),
    createExecutionProfile({ ...base, osVersion: '19.0' }),
    createExecutionProfile({
      ...base,
      viewport: { width: 834, height: 1194 },
    }),
    createExecutionProfile({ ...base, devicePixelRatio: 3 }),
    createExecutionProfile({ ...base, execution: 'remote' }),
  ];

  assert.equal(new Set(profiles.map((profile) => profile.key)).size, 6);
  assert.equal(
    new Set(profiles.map((profile) => profile.visualBaselineKey)).size,
    5,
  );
  assert.ok(profiles.every((profile) => Object.isFrozen(profile)));
});

test('the same canonical profile is stable regardless of object identity', () => {
  const input = {
    target: WEB_TARGET,
    automationProfile: WEB_CHROMIUM_PROFILE,
    deviceName: 'Chromium',
    osVersion: 'managed',
    viewport: { width: 1200, height: 720 },
    devicePixelRatio: 1,
    locale: 'en-US',
    theme: 'light' as const,
    execution: 'local' as const,
  };
  const first = createExecutionProfile(input);
  const second = createExecutionProfile({
    ...input,
    viewport: { ...input.viewport },
  });

  assert.equal(first.key, second.key);
  assert.equal(first.visualBaselineKey, second.visualBaselineKey);
});

test('two run identities of one profile produce different artifact roots', () => {
  const profile = createExecutionProfile({
    target: WEB_TARGET,
    automationProfile: WEB_CHROMIUM_PROFILE,
    deviceName: 'Chromium',
    osVersion: 'managed',
    viewport: { width: 1200, height: 720 },
    devicePixelRatio: 1,
    locale: 'en-US',
    theme: 'light',
    execution: 'local',
  });
  const first = createExecutionContext(profile, {
    CRYSTAL_E2E_RUN_ID: 'run-a',
  });
  const second = createExecutionContext(profile, {
    CRYSTAL_E2E_RUN_ID: 'run-b',
  });

  assert.notEqual(
    executionArtifactRoot('/repo/e2e', first),
    executionArtifactRoot('/repo/e2e', second),
  );
  assert.equal(
    executionArtifactRoot('/repo/e2e', first),
    resolve('/repo/e2e', 'artifacts', profile.key, 'run-a'),
  );
});

test('automation backends for one product target get distinct artifact identities', () => {
  const base = {
    target: MACOS_TARGET,
    deviceName: 'Local Mac',
    osVersion: 'managed',
    viewport: { width: 1280, height: 832 },
    devicePixelRatio: 2,
    locale: 'en-US',
    theme: 'light' as const,
    execution: 'local' as const,
  };
  const embedded = createExecutionProfile({
    ...base,
    automationProfile: MACOS_EMBEDDED_PROFILE,
  });
  const mac2 = createExecutionProfile({
    ...base,
    automationProfile: MACOS_MAC2_PROFILE,
  });

  assert.equal(embedded.automationProfileId, 'macos-embedded');
  assert.equal(mac2.automationProfileId, 'macos-mac2');
  assert.notEqual(embedded.key, mac2.key);
  assert.equal(embedded.visualBaselineKey, null);
  assert.match(mac2.visualBaselineKey ?? '', /macos-png/);
});

test('execution profile construction rejects a backend for another product target', () => {
  assert.throws(
    () =>
      createExecutionProfile({
        target: WEB_TARGET,
        automationProfile: MACOS_EMBEDDED_PROFILE,
        deviceName: 'Chromium',
        osVersion: 'managed',
        viewport: { width: 1200, height: 720 },
        devicePixelRatio: 1,
        locale: 'en-US',
        theme: 'light',
        execution: 'local',
      }),
    /macos-embedded.*macos-metal.*web-chromium-wasm/,
  );
});

test('automated and parallel runs require an explicit id', () => {
  assert.throws(() => resolveRunId({ CI: 'true' }), /CRYSTAL_E2E_RUN_ID/);
  assert.throws(
    () => resolveRunId({ CRYSTAL_E2E_PARALLEL: 'true' }),
    /CRYSTAL_E2E_RUN_ID/,
  );
});

test('local run ids are collision-resistant and injectable for deterministic tests', () => {
  let sequence = 0;
  const createLocal = () =>
    resolveRunId(
      {},
      {
        now: () => new Date('2026-07-18T12:00:00.000Z'),
        randomId: () => `random-${(sequence += 1)}`,
      },
    );

  assert.equal(createLocal(), 'local-20260718t120000000z-random-1');
  assert.equal(createLocal(), 'local-20260718t120000000z-random-2');
  assert.equal(
    resolveRunId({ CRYSTAL_E2E_RUN_ID: 'farm-42-worker-3' }),
    'farm-42-worker-3',
  );
  assert.throws(
    () => resolveRunId({ CRYSTAL_E2E_RUN_ID: '../escape' }),
    /filesystem-safe/,
  );
});
