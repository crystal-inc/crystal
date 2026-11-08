import { strict as assert } from 'node:assert';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { symbolConfig, uploadSourceMaps } from './analytics-symbols.ts';

test('symbol upload is opt-in, validates configuration and preserves maps on failure', () => {
  const root = mkdtempSync(join(tmpdir(), 'crystal-symbols-'));
  try {
    const dist = join(root, 'dist');
    mkdirSync(dist);
    const map = join(dist, 'app.js.map');
    const log = join(root, 'calls');
    const cli = join(root, 'fake-cli');
    writeFileSync(
      cli,
      '#!/bin/sh\nprintf "%s\\n" "$*" >> "$TEST_CALLS"\n[ "$TEST_FAIL" != "$2" ]\n',
      { mode: 0o755 },
    );
    writeFileSync(map, '{}');
    uploadSourceMaps(dist, {}, cli);
    assert.equal(existsSync(log), false);
    assert.equal(existsSync(map), true);
    assert.throws(
      () => symbolConfig({ SENTRY_AUTH_TOKEN: 'secret' }),
      /SENTRY_ORG/,
    );
    const env = {
      SENTRY_AUTH_TOKEN: 'secret',
      SENTRY_ORG: 'org',
      SENTRY_PROJECT: 'project',
      VITE_APP_BUILD: 'build-1',
      TEST_CALLS: log,
      TEST_FAIL: 'upload',
    };
    assert.throws(() => uploadSourceMaps(dist, env, cli), /command failed/);
    assert.equal(existsSync(map), true);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /sourcemaps inject/);
    assert.match(
      calls,
      /sourcemaps upload --strict --org org --project project --release build-1/,
    );
    assert.doesNotMatch(calls, /secret/);
    uploadSourceMaps(dist, { ...env, TEST_FAIL: '' }, cli);
    assert.equal(existsSync(map), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
