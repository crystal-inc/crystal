import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ToastOptions } from '@repo/ui-kit/feedback/notify';
import {
  GITHUB_REPOSITORY_URL,
  presentGitHubStarPrompt,
} from '@/features/github-star/GitHubStarPrompt';
import {
  STAR_PROMPT_MESSAGES,
  STAR_PROMPT_MIN_ACTIVE_MS,
} from '@/features/github-star/githubStarSchedule';
import {
  addActiveTime,
  noteAgentGeneration,
} from '@/shared/usage-milestones/usageMilestones';
import { holdAppNotices } from '@/shared/app-notices/appNoticeHold';

const toast = vi.hoisted(() => ({ notify: vi.fn(), dismiss: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: toast.notify }));

const DAY = 24 * 60 * 60 * 1000;
let now = 1_000_000;
const open = vi.fn();
let stop: (() => void) | undefined;

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  now = 1_000_000;
  toast.notify.mockReturnValue({ dismiss: toast.dismiss });
});
afterEach(() => {
  stop?.();
  stop = undefined;
});

const start = () => {
  stop = presentGitHubStarPrompt({ now: () => now, open });
};
const lastOptions = () => toast.notify.mock.lastCall![1] as ToastOptions;
const closeByReader = () => lastOptions().onDismiss!();
const restart = () => {
  stop?.();
  start();
};

it('asks only after an hour of active use and one finished agent generation', () => {
  start();
  addActiveTime(STAR_PROMPT_MIN_ACTIVE_MS);
  expect(toast.notify).not.toHaveBeenCalled();
  noteAgentGeneration();
  expect(toast.notify).toHaveBeenCalledExactlyOnceWith(
    STAR_PROMPT_MESSAGES[0],
    expect.objectContaining({
      durationMs: 0,
      placement: 'app',
      dismissible: true,
      button: expect.objectContaining({ text: 'Star on GitHub' }),
    }),
  );
});

it('a generation alone, or less than an hour, is not enough', () => {
  start();
  noteAgentGeneration();
  addActiveTime(STAR_PROMPT_MIN_ACTIVE_MS - 1);
  expect(toast.notify).not.toHaveBeenCalled();
});

it('shown once: reopening the app without closing it does not show it again', () => {
  addActiveTime(STAR_PROMPT_MIN_ACTIVE_MS);
  noteAgentGeneration();
  start();
  expect(toast.notify).toHaveBeenCalledOnce();
  stop!(); // the app closes; teardown is not the reader closing it
  now += 40 * DAY;
  start();
  expect(toast.notify).toHaveBeenCalledOnce();
});

it('after a close: again two days later, a last time a month after, then never', () => {
  addActiveTime(STAR_PROMPT_MIN_ACTIVE_MS);
  noteAgentGeneration();
  start();
  closeByReader();
  now += 2 * DAY - 1;
  restart();
  expect(toast.notify).toHaveBeenCalledTimes(1);
  now += 1;
  restart();
  expect(toast.notify).toHaveBeenCalledTimes(2);
  expect(toast.notify.mock.lastCall![0]).toBe(STAR_PROMPT_MESSAGES[1]);
  closeByReader();
  now += 30 * DAY;
  restart();
  expect(toast.notify).toHaveBeenCalledTimes(3);
  expect(toast.notify.mock.lastCall![0]).toBe(STAR_PROMPT_MESSAGES[2]);
  closeByReader();
  now += 365 * DAY;
  restart();
  expect(toast.notify).toHaveBeenCalledTimes(3);
});

it('starring opens the repository and ends the prompt for good', () => {
  addActiveTime(STAR_PROMPT_MIN_ACTIVE_MS);
  noteAgentGeneration();
  start();
  lastOptions().button!.action();
  lastOptions().onDismiss!();
  expect(open).toHaveBeenCalledExactlyOnceWith(GITHUB_REPOSITORY_URL);
  now += 400 * DAY;
  restart();
  expect(toast.notify).toHaveBeenCalledOnce();
});

it('waits while the tour holds app notices', () => {
  addActiveTime(STAR_PROMPT_MIN_ACTIVE_MS);
  noteAgentGeneration();
  const release = holdAppNotices();
  start();
  expect(toast.notify).not.toHaveBeenCalled();
  release();
  expect(toast.notify).toHaveBeenCalledOnce();
});
