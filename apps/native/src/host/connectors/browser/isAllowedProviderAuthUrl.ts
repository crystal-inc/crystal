import type { ManagedProvider } from '@repo/api-contracts';
import { PROVIDER_AUTH_BROWSER_POLICIES } from './policies/registry';

/** Independent webview validation before a helper-supplied URL reaches the browser. */
export function isAllowedProviderAuthUrl(
  provider: ManagedProvider,
  url: URL,
): boolean {
  const policy = PROVIDER_AUTH_BROWSER_POLICIES[provider];
  return (
    url.protocol === 'https:' &&
    url.hostname === policy.hostname &&
    (policy.pathname === undefined || url.pathname === policy.pathname)
  );
}
