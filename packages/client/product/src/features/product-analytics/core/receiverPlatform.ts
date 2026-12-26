import type { ProductAnalyticsEvent } from '@repo/api-contracts';

type Platform = ProductAnalyticsEvent['platform'];

/** Older receivers validate a closed enum, including during offline replay. */
export function receiverPlatform(
  platform: Platform,
  expanded: boolean,
): Platform {
  return !expanded && (platform === 'windows' || platform === 'linux')
    ? 'unknown'
    : platform;
}
