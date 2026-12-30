import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ToastOptions } from '@repo/ui-kit/feedback/notify';
import { presentNudges } from '@/features/nudges/presentNudges';
import { NUDGES } from '@/features/nudges/nudges';
import type { NudgeDefinition } from '@/features/nudges/nudge.types';
import {
  addActiveTime,
  noteAgentGeneration,
} from '@/shared/usage-milestones/usageMilestones';
import { holdAppNotices } from '@/shared/app-notices/appNoticeHold';

const toast = vi.hoisted(() => ({ notify: vi.fn(), dismiss: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: toast.notify }));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
let now = 1_000_000;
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

function nudge(overrides: Partial<NudgeDefinition> = {}): NudgeDefinition {
  return {
    id: 'test',
    ready: ({ usage }) => usage.agentGenerations >= 1,
    reminders: [2 * DAY, 30 * DAY],
    messages: ['first', 'second', 'last'],
    action: { text: 'Do it', run: vi.fn() },
    ...overrides,
  };
}

const start = (nudges: readonly NudgeDefinition[]) => {
  stop?.();
  stop = presentNudges(nudges, { now: () => now });
};
const lastOptions = () => toast.notify.mock.lastCall![1] as ToastOptions;
const closeByReader = () => lastOptions().onDismiss!();

it('shows when ready, as the sticky app toast with the action button', () => {
  start([nudge()]);
  expect(toast.notify).not.toHaveBeenCalled();
  noteAgentGeneration();
  expect(toast.notify).toHaveBeenCalledExactlyOnceWith(
    'first',
    expect.objectContaining({
      durationMs: 0,
      placement: 'app',
      dismissible: true,
      button: expect.objectContaining({ text: 'Do it' }),
    }),
  );
});

it('counts a show at once: quitting the app with it open never brings it back', () => {
  noteAgentGeneration();
  const n = nudge();
  // Quitting runs no teardown: the next launch starts over the stored state.
  const quit = presentNudges([n], { now: () => now });
  now += 400 * DAY;
  start([n]);
  expect(toast.notify).toHaveBeenCalledOnce();
  quit();
});

it('shows again when the app took it down before the reader answered it', () => {
  noteAgentGeneration();
  const n = nudge();
  start([n]);
  // Signing out, or React mounting the app again (StrictMode), tears it down unanswered.
  stop!();
  stop = undefined;
  start([n]);
  expect(toast.notify).toHaveBeenCalledTimes(2);
  expect(toast.notify.mock.lastCall![0]).toBe('first');
});

it('after each close, follows its reminders, then stops', () => {
  noteAgentGeneration();
  const n = nudge();
  start([n]);
  closeByReader();
  now += 2 * DAY - 1;
  start([n]);
  expect(toast.notify).toHaveBeenCalledTimes(1);
  now += 1;
  start([n]);
  expect(toast.notify.mock.lastCall![0]).toBe('second');
  closeByReader();
  now += 30 * DAY;
  start([n]);
  expect(toast.notify.mock.lastCall![0]).toBe('last');
  closeByReader();
  now += 400 * DAY;
  start([n]);
  expect(toast.notify).toHaveBeenCalledTimes(3);
});

it('its action runs once and ends it for good', () => {
  noteAgentGeneration();
  const n = nudge();
  start([n]);
  lastOptions().button!.action();
  lastOptions().onDismiss!();
  expect(n.action.run).toHaveBeenCalledOnce();
  now += 400 * DAY;
  start([n]);
  expect(toast.notify).toHaveBeenCalledOnce();
});

it('shows one nudge at a time, the next after the first closes', () => {
  noteAgentGeneration();
  start([
    nudge({ id: 'a', messages: ['a'] }),
    nudge({ id: 'b', messages: ['b'] }),
  ]);
  expect(toast.notify).toHaveBeenCalledExactlyOnceWith('a', expect.anything());
  closeByReader();
  expect(toast.notify).toHaveBeenLastCalledWith('b', expect.anything());
});

it('waits while app notices are held', () => {
  noteAgentGeneration();
  const release = holdAppNotices();
  start([nudge()]);
  expect(toast.notify).not.toHaveBeenCalled();
  release();
  expect(toast.notify).toHaveBeenCalledOnce();
});

it('the GitHub star asks after an hour of use and one agent generation, three times at most', () => {
  const star = NUDGES.find((n) => n.id === 'github-star')!;
  const ready = (activeMs: number, agentGenerations: number) =>
    star.ready({ usage: { activeMs, agentGenerations }, now });
  expect(ready(HOUR, 1)).toBe(true);
  expect(ready(HOUR - 1, 5)).toBe(false);
  expect(ready(10 * HOUR, 0)).toBe(false);
  expect(star.reminders).toEqual([2 * DAY, 30 * DAY]);
  expect(star.title).toBe('Enjoying Crystal?');
  expect(star.messages).toEqual([
    'We build it open-source, and every star counts for us',
  ]);
  expect(star.action.text).toBe('Star on GitHub');
  addActiveTime(HOUR);
  noteAgentGeneration();
  start(NUDGES);
  expect(toast.notify).toHaveBeenCalledExactlyOnceWith(
    star.messages[0],
    expect.objectContaining({
      title: star.title,
      button: expect.objectContaining({ icon: star.action.icon }),
    }),
  );
});
