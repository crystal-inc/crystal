import { pathToFileURL } from 'node:url';

type Env = Readonly<Record<string, string | undefined>>;
/** Operator evidence only: no network, credential values, activation or private configuration inspection. */
export function analyticsReadiness(env: Env) {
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
    configured('VITE_SENTRY_DSN') && https('VITE_SENTRY_DSN'),
    'sentry_frontend_missing',
  );
  const managementReady =
    configured('ANALYTICS_POSTHOG_MANAGEMENT_TOKEN') &&
    !env.ANALYTICS_POSTHOG_MANAGEMENT_TOKEN!.startsWith('phc_') &&
    https('ANALYTICS_POSTHOG_MANAGEMENT_HOST') &&
    /^[0-9]+$/.test(env.ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID ?? '');
  requireSetting(managementReady, 'posthog_erasure_management_missing');
  const rawEnabled = enabled('ANALYTICS_NATIVE_RAW_REPORTS_ENABLED');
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
      ready: rawEnabled && mode === 'remote' && https('VITE_SENTRY_DSN'),
    },
    notes: [
      'Readiness is configuration evidence, not proof of supplier receipt, consent, erasure or symbolication.',
      'Provider Free plans enforce their own quotas. No manual period or mirrored billing counter is required.',
      'Raw reports additionally require current explicit account/device permission; the operator flag does not establish consent.',
      'Sentry erasure may need operator review of exact event/issue targets; a shared issue must not be deleted blindly.',
      'Verify the signed app, offline resume, provider refusal handling, dashboard queries and all deletion phases before rollout.',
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
