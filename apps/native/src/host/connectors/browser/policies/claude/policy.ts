import type { ProviderAuthBrowserPolicy } from '../definition';

export const claudeAuthBrowserPolicy = {
  hostname: 'claude.ai',
  pathname: '/oauth/authorize',
} satisfies ProviderAuthBrowserPolicy;
