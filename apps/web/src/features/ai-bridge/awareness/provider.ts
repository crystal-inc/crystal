import type { PresenceProvider } from '@repo/renderer';

/** Identity export — clarifies that bridge uses the existing PresenceProvider
 *  with new keyed API (from Task 4 refactor) as its awareness substrate. */
export type AwarenessSubstrate = Pick<
  PresenceProvider,
  'setLocalKey' | 'setSharedKey' | 'getKeyedPresences' | 'subscribeKeyed'
>;
