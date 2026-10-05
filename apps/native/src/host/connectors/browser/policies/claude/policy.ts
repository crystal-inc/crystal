import type { ProviderAuthBrowserPolicy } from '../definition';

export const claudeAuthBrowserPolicies = [
  { hostname: 'claude.com', pathname: '/cai/oauth/authorize' },
  { hostname: 'claude.ai', pathname: '/oauth/authorize' },
] satisfies readonly ProviderAuthBrowserPolicy[];
