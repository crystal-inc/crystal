import { Star } from '@repo/ui-kit/icons';
import { getClientHost } from '@/platform';
import type { NudgeDefinition } from './nudge.types';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const GITHUB_REPOSITORY_URL = 'https://github.com/crystal-inc/crystal';

function openExternal(url: string): void {
  const browser = getClientHost().browser;
  if (!browser) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  browser.openExternal(url).catch((error: unknown) => {
    console.warn('[nudges] could not open', url, error);
  });
}

/**
 * Every nudge the app shows, in priority order: when it first appears, when it comes back
 * after a close, what it says each time and what its button does. Add new ones here.
 */
export const NUDGES: readonly NudgeDefinition[] = [
  {
    id: 'github-star',
    ready: ({ usage }) => usage.activeMs >= HOUR && usage.agentGenerations >= 1,
    reminders: [2 * DAY, 30 * DAY],
    messages: [
      'Enjoying Crystal? It’s open source. If it helped today, a GitHub star helps other designers find it.',
      'Still enjoying Crystal? A GitHub star takes a second and helps other designers find it.',
      'Last nudge, promise. If Crystal earned it, a GitHub star helps it grow.',
    ],
    action: {
      text: 'Star on GitHub',
      icon: Star,
      run: () => openExternal(GITHUB_REPOSITORY_URL),
    },
  },
];
