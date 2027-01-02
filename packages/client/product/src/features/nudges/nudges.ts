import { GITHUB_REPOSITORY_URL } from '@/shared/githubLinks';
import { openInBrowser } from '@/shared/openInBrowser';
import { ButtonStar } from './ButtonStar';
import type { NudgeDefinition } from './nudge.types';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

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
    action: {
      text: 'Star on GitHub',
      icon: ButtonStar,
      run: () => openInBrowser(GITHUB_REPOSITORY_URL),
    },
  },
];
