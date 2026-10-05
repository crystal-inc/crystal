import type { ManagedProvider } from '@repo/api-contracts';
import { PROVIDER_AUTH_BROWSER_POLICIES } from './policies/registry';

/** Independent webview validation before a helper-supplied URL reaches the browser. */
export function isAllowedProviderAuthUrl(
  provider: ManagedProvider,
  url: URL,
): boolean {
  const policies = PROVIDER_AUTH_BROWSER_POLICIES[provider];
  return (
    url.username === '' &&
    url.password === '' &&
    policies.some(
      (policy) =>
        url.origin === `https://${policy.hostname}` &&
        (policy.pathname === undefined || url.pathname === policy.pathname),
    )
  );
}
