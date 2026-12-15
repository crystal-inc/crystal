import assert from 'node:assert/strict';

import { E2E_TEST_TIMEOUT_MS } from '../../config/createWdioConfig.ts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { repoRoot } from '../../config/createWdioConfig.ts';
import { config } from '../../config/targets/macosEmbedded.ts';
import { nativeBackgroundMode } from '../../config/nativeBackground.ts';
import { NATIVE_E2E_APP_BUNDLE_PATH } from '../../config/nativeE2EArtifact.ts';
import { createTargetExecutionPlan } from '../../config/executionPlan.ts';
import {
  e2eSpec,
  isSpecProfileEligible,
  resolveSpecSelection,
} from '../../config/suites.ts';
import { MACOS_EMBEDDED_PROFILE } from '../../harness/core/runtime/automationProfile.ts';
import { EmbeddedLocatorService } from '../../services/embeddedWebdriver/EmbeddedLocatorService.ts';
import { MACOS_TARGET } from '../../harness/core/runtime/target.ts';

const mode = nativeBackgroundMode();

const EMBEDDED_EDITOR_SPECS = [
  'specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-descendant-editing.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-entry-guard.e2e.ts',
  'specs/editor/creation/create-arrow.e2e.ts',
  'specs/editor/creation/create-ellipse.e2e.ts',
  'specs/editor/creation/create-frame.e2e.ts',
  'specs/editor/creation/create-line.e2e.ts',
  'specs/editor/creation/create-polygon.e2e.ts',
  'specs/editor/creation/create-rectangle.e2e.ts',
  'specs/editor/creation/create-section.e2e.ts',
  'specs/editor/creation/create-slice.e2e.ts',
  'specs/editor/creation/create-star.e2e.ts',
  'specs/editor/creation/frame-held-capture.e2e.ts',
  'specs/editor/tokens/tokens.authoring.e2e.ts',
  'specs/editor/tokens/tokens.cascade.e2e.ts',
  'specs/editor/tokens/tokens.effects.e2e.ts',
  'specs/editor/tokens/tokens.inspector.e2e.ts',
  'specs/editor/tokens/tokens.instance-ownership.e2e.ts',
  'specs/editor/tokens/tokens.persistence.e2e.ts',
  'specs/editor/tokens/tokens.references.e2e.ts',
  'specs/editor/transforms/option-drag-duplication.e2e.ts',
  'specs/editor/transforms/selection-transforms.e2e.ts',
] as const;
const DIAGNOSTIC_CREATION_SPECS = [
  'specs/editor/creation/native-pointer.delivery.gate.e2e.ts',
  'specs/editor/creation/native-pointer.gate.e2e.ts',
] as const;

interface TauriConfig {
  app?: {
    withGlobalTauri?: boolean;
  };
}

function readTauriConfig(fileName: string): TauriConfig {
  return JSON.parse(
    readFileSync(resolve(repoRoot, 'apps/native/src-tauri', fileName), 'utf8'),
  ) as TauriConfig;
}

function flattenSpecEntries(
  entries: readonly (string | readonly string[])[],
): string[] {
  return entries.flatMap((entry) =>
    typeof entry === 'string' ? [entry] : entry,
  );
}

function isNativeRuntimeServiceImplementation(
  implementation: unknown,
): boolean {
  return (
    typeof implementation === 'function' &&
    implementation.name === 'CrystalNativeRuntimeService'
  );
}

function isServiceTuple(
  service: unknown,
): service is readonly [unknown, unknown] {
  return Array.isArray(service) && service.length >= 2;
}

function findNativeRuntimeServiceOptions(
  services: readonly unknown[],
): unknown {
  for (const service of services) {
    if (
      isServiceTuple(service) &&
      isNativeRuntimeServiceImplementation(service[0])
    ) {
      return service[1];
    }
  }

  return undefined;
}

function findTauriServiceOptions(services: readonly unknown[]): unknown {
  for (const service of services) {
    if (isServiceTuple(service) && service[0] === 'tauri') {
      return service[1];
    }
  }

  return undefined;
}

test('macOS embedded execution uses one retry-free session', () => {
  assert.equal(config.maxInstances, 1);
  assert.equal(config.connectionRetryCount, 0);
  assert.equal(config.waitforTimeout, 10_000);
  assert.deepEqual(config.mochaOpts, {
    timeout: E2E_TEST_TIMEOUT_MS,
    failHookAffectedTests: false,
    retries: 0,
  });
  assert.equal(config.specFileRetries, 0);
});

test('macOS embedded owns packaged-app cleanup around its session', () => {
  assert.equal(typeof config.onPrepare, 'function');
  assert.equal(typeof config.onComplete, 'function');
});

test('macOS embedded execution uses its eligible plan instead of one hardcoded creation spec', () => {
  const selectedConcreteSpecs = resolveSpecSelection(
    { kind: 'suites', names: ['editor'] },
    MACOS_TARGET,
  ).filter((spec) =>
    isSpecProfileEligible(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, spec),
  );
  const expectedSpecs = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: selectedConcreteSpecs,
    profileSelection: {
      mode: 'forced',
      profile: MACOS_EMBEDDED_PROFILE,
    },
  }).partitions[0]?.specs;
  const selectedSpecs = flattenSpecEntries(config.specs ?? []);

  assert.deepEqual(config.specs, expectedSpecs);
  assert.deepEqual(
    selectedSpecs.toSorted(),
    EMBEDDED_EDITOR_SPECS.map((spec) => e2eSpec(spec)).toSorted(),
  );
  assert.deepEqual(
    DIAGNOSTIC_CREATION_SPECS.filter((spec) =>
      selectedSpecs.includes(e2eSpec(spec)),
    ),
    [],
  );
});

test('macOS embedded execution composes Tauri with one local native E2E runtime service', () => {
  const services = config.services ?? [];
  const serviceImplementations = services.map((service) =>
    Array.isArray(service) ? service[0] : service,
  );

  assert.deepEqual(
    {
      total: services.length,
      tauri: serviceImplementations.filter(
        (implementation) => implementation === 'tauri',
      ).length,
      nativeRuntime: serviceImplementations.filter(
        isNativeRuntimeServiceImplementation,
      ).length,
      appium: serviceImplementations.filter(
        (implementation) => implementation === 'appium',
      ).length,
    },
    {
      total: 3,
      tauri: 1,
      nativeRuntime: 1,
      appium: 0,
    },
  );
});

test('macOS embedded services use the WDIO runtime-compatible tuple form', () => {
  assert.equal((config.services ?? []).every(Array.isArray), true);
});

test('macOS embedded exposes startup failures and ignores persisted AppKit window state', () => {
  assert.deepEqual(findTauriServiceOptions(config.services ?? []), {
    appArgs: ['-ApplePersistenceIgnoreState', 'YES'],
    env: {
      CRYSTAL_E2E_BACKGROUND: mode.background ? '1' : '0',
      CRYSTAL_E2E_VOLATILE_SESSION: mode.volatileSession ? '1' : '0',
    },
    captureBackendLogs: true,
    driverProvider: 'embedded',
  });
});

test('macOS embedded only activates the packaged app in foreground mode', () => {
  assert.deepEqual(
    findNativeRuntimeServiceOptions(config.services ?? []),
    mode.background ? {} : { applicationPath: NATIVE_E2E_APP_BUNDLE_PATH },
  );
});

test('background mode is opt-in, and a volatile session only applies to it', () => {
  assert.deepEqual(nativeBackgroundMode({}), {
    background: false,
    volatileSession: false,
  });
  assert.deepEqual(
    nativeBackgroundMode({ CRYSTAL_E2E_VOLATILE_SESSION: '1' }),
    { background: false, volatileSession: false },
  );
  assert.deepEqual(nativeBackgroundMode({ CRYSTAL_E2E_BACKGROUND: '0' }), {
    background: false,
    volatileSession: false,
  });
  assert.deepEqual(nativeBackgroundMode({ CRYSTAL_E2E_BACKGROUND: '1' }), {
    background: true,
    volatileSession: false,
  });
  assert.deepEqual(
    nativeBackgroundMode({
      CRYSTAL_E2E_BACKGROUND: '1',
      CRYSTAL_E2E_VOLATILE_SESSION: '1',
    }),
    { background: true, volatileSession: true },
  );
});

test('macOS embedded execution points Tauri at the release-derived worktree app', () => {
  assert.deepEqual(config.capabilities, [
    {
      browserName: 'tauri',
      'tauri:options': {
        application: resolve(
          NATIVE_E2E_APP_BUNDLE_PATH,
          'Contents',
          'MacOS',
          'Crystal',
        ),
      },
    },
  ]);
});

test('global Tauri injection is enabled only by the E2E config overlay', () => {
  assert.equal(
    readTauriConfig('tauri.e2e.conf.json').app?.withGlobalTauri,
    true,
  );
  assert.equal(
    readTauriConfig('tauri.conf.json').app?.withGlobalTauri,
    undefined,
  );
});

test('embedded provider installs one locator transaction boundary', () => {
  assert.equal(
    (config.services ?? []).filter(
      (service) =>
        Array.isArray(service) && service[0] === EmbeddedLocatorService,
    ).length,
    1,
  );
});
