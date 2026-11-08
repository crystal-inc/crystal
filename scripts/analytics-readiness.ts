import { pathToFileURL } from 'node:url';

type Env = Readonly<Record<string, string | undefined>>;
/** Operator evidence only: no network, credential values, activation or guessed billing windows. */
export function analyticsReadiness(env: Env, now = new Date()) {
  const blockers: string[] = [];
  const configured = (key: string) => !!env[key]?.trim();
  const enabled = (key: string) => env[key] === 'true';
  const requireSetting = (condition: boolean, code: string) => {
    if (!condition) blockers.push(code);
  };
  const https = (key: string) => {
    try {
      const url = new URL(env[key] ?? '');
      return (
        url.protocol === 'https:' && !url.password && !url.hash && !url.search
      );
    } catch {
      return false;
    }
  };
  const currentPeriod = (prefix: string) => {
    const start = Date.parse(env[`${prefix}_PERIOD_START`] ?? '');
    const end = Date.parse(env[`${prefix}_PERIOD_END`] ?? '');
    return (
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      start <= now.getTime() &&
      now.getTime() < end
    );
  };
  const mode = env.VITE_ANALYTICS_MODE ?? 'local';
  requireSetting(mode === 'remote', 'frontend_remote_disabled');
  requireSetting(
    configured('VITE_POSTHOG_KEY') && https('VITE_POSTHOG_HOST'),
    'posthog_frontend_missing',
  );
  requireSetting(https('VITE_API_URL'), 'frontend_api_missing');
  requireSetting(
    enabled('ANALYTICS_POSTHOG_ENABLED'),
    'posthog_export_disabled',
  );
  requireSetting(
    configured('ANALYTICS_POSTHOG_TOKEN') && https('ANALYTICS_POSTHOG_HOST'),
    'posthog_server_missing',
  );
  requireSetting(
    enabled('ANALYTICS_POSTHOG_ZERO_OVERAGE_VERIFIED'),
    'posthog_zero_overage_unverified',
  );
  requireSetting(
    currentPeriod('ANALYTICS_POSTHOG'),
    'posthog_period_not_current',
  );
  requireSetting(
    enabled('AGENT_ACTIVITY_REPORTS_ENABLED'),
    'agent_reports_disabled',
  );
  requireSetting(
    configured('VITE_SENTRY_DSN') && https('VITE_SENTRY_DSN'),
    'sentry_frontend_missing',
  );
  requireSetting(
    enabled('ANALYTICS_NATIVE_ZERO_OVERAGE_VERIFIED'),
    'sentry_zero_overage_unverified',
  );
  requireSetting(
    currentPeriod('ANALYTICS_NATIVE'),
    'sentry_period_not_current',
  );
  const managementReady =
    configured('ANALYTICS_POSTHOG_MANAGEMENT_TOKEN') &&
    !env.ANALYTICS_POSTHOG_MANAGEMENT_TOKEN!.startsWith('phc_') &&
    https('ANALYTICS_POSTHOG_MANAGEMENT_HOST') &&
    /^[0-9]+$/.test(env.ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID ?? '');
  requireSetting(managementReady, 'posthog_erasure_management_missing');
  const rawEnabled = enabled('ANALYTICS_NATIVE_RAW_REPORTS_ENABLED');
  const bytes = Number(env.ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES ?? 0);
  const rawBudget = Number.isSafeInteger(bytes) && bytes > 0;
  if (rawEnabled) requireSetting(rawBudget, 'native_attachment_budget_missing');
  const symbolsConfigured =
    configured('SENTRY_AUTH_TOKEN') &&
    configured('SENTRY_ORG') &&
    configured('SENTRY_PROJECT') &&
    configured('VITE_APP_BUILD');
  return {
    mode,
    remoteReady: blockers.length === 0,
    blockers,
    posthogManagementConfigured: managementReady,
    symbolUploadConfigured: symbolsConfigured,
    nativeRaw: {
      enabled: rawEnabled,
      ready:
        rawEnabled &&
        rawBudget &&
        currentPeriod('ANALYTICS_NATIVE') &&
        enabled('ANALYTICS_NATIVE_ZERO_OVERAGE_VERIFIED'),
    },
    notes: [
      'Readiness is configuration evidence, not proof of supplier receipt, consent, erasure or symbolication.',
      'Supplier periods are explicit. Delivery stops outside them; renew only from verified supplier boundaries.',
      'Raw reports additionally require current explicit account/device permission; no byte allowance enables that permission.',
      'Sentry erasure may need operator review of exact event/issue targets; a shared issue must not be deleted blindly.',
      'Verify the signed app, hidden same-agent reporting, offline resume, quotas, dashboard queries and all deletion phases before rollout.',
    ],
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const report = analyticsReadiness(process.env);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (process.argv.includes('--require-remote') && !report.remoteReady)
    process.exitCode = 1;
}
