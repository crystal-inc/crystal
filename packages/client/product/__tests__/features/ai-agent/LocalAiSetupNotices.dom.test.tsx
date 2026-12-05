import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import * as platform from '@/platform';
import type { LocalAiHost, LocalAiSetupState } from '@/platform';
import {
  LocalAiSetupNotices,
  setupNotice,
} from '@/features/ai-agent/setup/LocalAiSetupNotices';

afterEach(async () => {
  cleanup();
  clearAllToasts();
  // Let Sonner publish the retired toast's dismissal before another Toaster mounts.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  vi.restoreAllMocks();
});

const messages = () => getToastsSnapshot().map((toast) => toast.message);

const OFFLINE: LocalAiSetupState = {
  issues: [{ component: 'node', kind: 'network', shortfallBytes: 0 }],
  spaceShortfallBytes: 0,
  installingPercent: null,
};
const OFFLINE_MESSAGE =
  'Couldn’t download your AI agents. Check your internet connection and try again.';
const installing = (installingPercent: number): LocalAiSetupState => ({
  ...OFFLINE,
  installingPercent,
});

function installSetupHost() {
  let emit: ((state: LocalAiSetupState) => void) | undefined;
  const unlisten = vi.fn();
  const retrySetup = vi.fn<() => Promise<LocalAiSetupState | null>>(
    async () => ({
      issues: [],
      spaceShortfallBytes: 0,
      installingPercent: null,
    }),
  );
  const resumeSetup = vi.fn();
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localAi: {
      async onSetupIssues(listener) {
        emit = listener;
        return unlisten;
      },
      retrySetup,
      resumeSetup,
    } as Partial<LocalAiHost> as LocalAiHost,
  });
  return {
    subscribed: () => emit !== undefined,
    emit: (state: LocalAiSetupState) => emit!(state),
    retrySetup,
    resumeSetup,
    unlisten,
  };
}

it('shows one toast for a space shortfall and resumes setup only while mounted', async () => {
  const { subscribed, emit, resumeSetup, unlisten } = installSetupHost();
  const view = render(<LocalAiSetupNotices />);
  await waitFor(() => expect(subscribed()).toBe(true));
  emit({
    issues: [
      {
        component: 'node',
        kind: 'insufficient-space',
        shortfallBytes: 90_000_000,
      },
      {
        component: 'claude',
        kind: 'insufficient-space',
        shortfallBytes: 80_000_000,
      },
    ],
    spaceShortfallBytes: 299_400_000,
    installingPercent: null,
  });
  await waitFor(() =>
    expect(messages()).toEqual([
      'There isn’t enough free space to set up your AI agents. Free about 300 MB and try again.',
    ]),
  );
  expect(getToastsSnapshot()[0]!.severity).toBe('warning');
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('online'));
  expect(resumeSetup.mock.calls).toEqual([['focus'], ['online']]);

  emit({ issues: [], spaceShortfallBytes: 0, installingPercent: null });
  await waitFor(() => expect(messages()).toEqual([]));
  view.unmount();
  expect(unlisten).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('online'));
  expect(resumeSetup).toHaveBeenCalledTimes(2);
});

it('restores a repeated failure and clears the progress toast after a successful retry', async () => {
  const user = userEvent.setup();
  const { subscribed, emit, retrySetup } = installSetupHost();
  let fail!: (state: LocalAiSetupState) => void;
  let succeed!: (state: LocalAiSetupState) => void;
  retrySetup
    .mockReturnValueOnce(new Promise((resolve) => (fail = resolve)))
    .mockReturnValueOnce(new Promise((resolve) => (succeed = resolve)));
  render(
    <>
      <Toaster />
      <LocalAiSetupNotices />
    </>,
  );
  await waitFor(() => expect(subscribed()).toBe(true));
  emit(OFFLINE);
  await waitFor(() => expect(messages()).toEqual([OFFLINE_MESSAGE]));
  await screen.findByText(OFFLINE_MESSAGE);

  expect(getToastsSnapshot()[0]!.button!.action()).toBe(false);
  expect(retrySetup).toHaveBeenCalledOnce();
  emit(installing(10));
  await waitFor(() =>
    expect(messages()).toEqual(['Installing your AI agents… 10%']),
  );
  await screen.findByText('Installing your AI agents… 10%');
  expect(getToastsSnapshot()[0]).toMatchObject({ busy: true });
  // The host sends no new issue event for the same failure.
  fail(OFFLINE);
  await waitFor(() => expect(messages()).toEqual([OFFLINE_MESSAGE]));
  await screen.findByText(OFFLINE_MESSAGE);
  expect(getToastsSnapshot()[0]).toMatchObject({
    severity: 'warning',
    button: { text: 'Try again' },
  });
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retrySetup).toHaveBeenCalledTimes(2);
  emit(installing(42));
  await screen.findByText('Installing your AI agents… 42%');
  const progress = getToastsSnapshot()[0]!;
  expect(progress).toMatchObject({ busy: true, dismissible: true });
  expect(progress.button).toBeUndefined();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(messages()).toEqual(['Installing your AI agents… 42%']);

  const solved = {
    issues: [],
    spaceShortfallBytes: 0,
    installingPercent: null,
  };
  emit(solved);
  succeed(solved);
  await waitFor(() => expect(messages()).toEqual([]));
});

it('keeps the retry’s progress hidden once closed, but still shows its outcome', async () => {
  const user = userEvent.setup();
  const { subscribed, emit } = installSetupHost();
  render(
    <>
      <Toaster />
      <LocalAiSetupNotices />
    </>,
  );
  await waitFor(() => expect(subscribed()).toBe(true));
  emit(installing(10));
  const progress = await screen.findByText('Installing your AI agents… 10%');
  await user.click(
    screen.getByRole('button', { name: 'Dismiss notification' }),
  );
  await waitFor(() => expect(progress.isConnected).toBe(false));
  expect(messages()).toEqual([]);
  emit(installing(60));
  expect(messages()).toEqual([]);
  emit(OFFLINE);
  await waitFor(() => expect(messages()).toEqual([OFFLINE_MESSAGE]));
});

it('puts progress first, then space, then the network; names no parts and ignores unknown kinds', () => {
  expect(
    setupNotice({
      issues: [
        { component: 'codex', kind: 'network', shortfallBytes: 0 },
        { component: 'node', kind: 'insufficient-space', shortfallBytes: 0 },
      ],
      spaceShortfallBytes: 1_234_000_000,
      installingPercent: null,
    })?.message,
  ).toBe(
    'There isn’t enough free space to set up your AI agents. Free about 1.3 GB and try again.',
  );
  expect(
    setupNotice({
      issues: [
        { component: 'codex', kind: 'network', shortfallBytes: 0 },
        { component: 'claude', kind: 'network', shortfallBytes: 0 },
      ],
      spaceShortfallBytes: 0,
      installingPercent: null,
    })?.message,
  ).toBe(OFFLINE_MESSAGE);
  expect(setupNotice(installing(7))).toEqual({
    message: 'Installing your AI agents… 7%',
    installing: true,
  });
  expect(
    setupNotice({
      issues: [
        { component: 'codex', kind: 'something-new', shortfallBytes: 0 },
      ],
      spaceShortfallBytes: 0,
      installingPercent: null,
    }),
  ).toBeNull();
});
