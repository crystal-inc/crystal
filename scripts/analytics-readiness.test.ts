import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyticsReadiness } from './analytics-readiness.ts';

test('public keys do not turn on delivery or make an unconfigured backend ready', () => {
  const report = analyticsReadiness(
    {
      VITE_POSTHOG_KEY: 'public-write-key',
      VITE_SENTRY_DSN: 'https://key@example.test/1',
    },
    new Date('2026-11-08T00:00:00Z'),
  );
  assert.equal(report.mode, 'local');
  assert.equal(report.remoteReady, false);
  assert.ok(report.blockers.includes('frontend_remote_disabled'));
  assert.ok(report.blockers.includes('posthog_export_disabled'));
});

test('expired supplier windows fail readiness even with keys and verification flags', () => {
  const report = analyticsReadiness(
    {
      VITE_ANALYTICS_MODE: 'remote',
      ANALYTICS_POSTHOG_ENABLED: 'true',
      ANALYTICS_POSTHOG_ZERO_OVERAGE_VERIFIED: 'true',
      ANALYTICS_POSTHOG_PERIOD_START: '2026-10-01T00:00:00Z',
      ANALYTICS_POSTHOG_PERIOD_END: '2026-11-01T00:00:00Z',
      ANALYTICS_NATIVE_ZERO_OVERAGE_VERIFIED: 'true',
      ANALYTICS_NATIVE_PERIOD_START: '2026-10-01T00:00:00Z',
      ANALYTICS_NATIVE_PERIOD_END: '2026-11-01T00:00:00Z',
    },
    new Date('2026-11-08T00:00:00Z'),
  );
  assert.ok(report.blockers.includes('posthog_period_not_current'));
  assert.ok(report.blockers.includes('sentry_period_not_current'));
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

test('readiness output never serializes credential values and raw memory needs a byte allowance', () => {
  const secret = 'do-not-display-sensitive-credential';
  const report = analyticsReadiness({
    ANALYTICS_POSTHOG_TOKEN: secret,
    ANALYTICS_POSTHOG_MANAGEMENT_TOKEN: secret,
    SENTRY_AUTH_TOKEN: secret,
    VITE_SENTRY_DSN: 'https://private-write-key@example.test/1',
    ANALYTICS_NATIVE_RAW_REPORTS_ENABLED: 'true',
    ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES: '0',
  });
  assert.equal(report.nativeRaw.ready, false);
  assert.ok(report.blockers.includes('native_attachment_budget_missing'));
  assert.ok(!JSON.stringify(report).includes(secret));
  assert.ok(!JSON.stringify(report).includes('private-write-key'));
});
