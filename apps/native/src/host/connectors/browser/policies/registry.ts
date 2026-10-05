import type { ManagedProvider } from '@repo/api-contracts';
import { claudeAuthBrowserPolicy } from './claude/policy';
import { codexAuthBrowserPolicy } from './codex/policy';
import type { ProviderAuthBrowserPolicy } from './definition';

export const PROVIDER_AUTH_BROWSER_POLICIES: Readonly<
  Record<ManagedProvider, ProviderAuthBrowserPolicy>
> = {
  codex: codexAuthBrowserPolicy,
  claude: claudeAuthBrowserPolicy,
};
