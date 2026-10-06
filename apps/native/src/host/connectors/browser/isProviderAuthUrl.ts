import type { ManagedProvider } from '@repo/api-contracts';

const AUTH_HOSTNAMES: Readonly<Record<ManagedProvider, readonly string[]>> = {
  claude: ['claude.com', 'claude.ai'],
  codex: ['auth.openai.com'],
};

/** The verified CLI chooses the path within its provider's sign-in domains. */
export function isProviderAuthUrl(
  provider: ManagedProvider,
  url: URL,
): boolean {
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    AUTH_HOSTNAMES[provider].includes(url.hostname)
  );
}
