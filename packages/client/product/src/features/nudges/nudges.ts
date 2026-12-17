import { Star, StarSolid } from '@repo/ui-kit/icons';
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
    title: 'Enjoying Crystal?',
    messages: ['We build it open-source, and every star counts for us'],
    medal: StarSolid,
    action: {
      text: 'Star on GitHub',
      icon: Star,
      variant: 'highlight',
      run: () => openExternal(GITHUB_REPOSITORY_URL),
    },
  },
];
