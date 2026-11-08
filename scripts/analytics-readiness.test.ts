import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyticsReadiness } from './analytics-readiness.ts';

test('public keys do not turn on delivery or make an unconfigured backend ready', () => {
  const report = analyticsReadiness({
    VITE_POSTHOG_KEY: 'public-write-key',
    VITE_SENTRY_DSN: 'https://key@example.test/1',
  });
  assert.equal(report.mode, 'local');
  assert.equal(report.remoteReady, false);
  assert.ok(report.blockers.includes('frontend_remote_disabled'));
  assert.ok(report.blockers.includes('posthog_export_disabled'));
});

test('remote setup needs no manual billing windows or duplicate quota flags', () => {
  const report = analyticsReadiness({
    VITE_ANALYTICS_MODE: 'remote',
    VITE_API_URL: 'https://api.example.test',
    VITE_POSTHOG_KEY: 'phc_fixture',
    VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
    VITE_SENTRY_DSN: 'https://public@example.test/1',
    ANALYTICS_POSTHOG_ENABLED: 'true',
    ANALYTICS_POSTHOG_HOST: 'https://eu.i.posthog.com',
    ANALYTICS_POSTHOG_TOKEN: 'phc_fixture',
    ANALYTICS_POSTHOG_MANAGEMENT_HOST: 'https://eu.posthog.com',
    ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID: '339913',
    ANALYTICS_POSTHOG_MANAGEMENT_TOKEN: 'phx_fixture',
    ANALYTICS_NATIVE_RAW_REPORTS_ENABLED: 'true',
  });
  assert.equal(report.remoteReady, true);
  assert.deepEqual(report.blockers, []);
  assert.equal(report.nativeRaw.ready, true);
});

test('capture credentials cannot silently stand in for private management access', () => {
  const report = analyticsReadiness({
    ANALYTICS_POSTHOG_MANAGEMENT_TOKEN: 'phc_public-not-management',
    ANALYTICS_POSTHOG_MANAGEMENT_HOST: 'https://eu.posthog.com',
    ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID: '339913',
  });
  assert.ok(report.blockers.includes('posthog_erasure_management_missing'));
  assert.equal(report.nativeRaw.enabled, false);
});

test('readiness output never serializes credential values and raw memory still needs a remote SDK', () => {
  const secret = 'do-not-display-sensitive-credential';
  const report = analyticsReadiness({
    ANALYTICS_POSTHOG_TOKEN: secret,
    ANALYTICS_POSTHOG_MANAGEMENT_TOKEN: secret,
    SENTRY_AUTH_TOKEN: secret,
    VITE_SENTRY_DSN: 'https://private-write-key@example.test/1',
    ANALYTICS_NATIVE_RAW_REPORTS_ENABLED: 'true',
  });
  assert.equal(report.nativeRaw.ready, false);
  assert.ok(!JSON.stringify(report).includes(secret));
  assert.ok(!JSON.stringify(report).includes('private-write-key'));
});
