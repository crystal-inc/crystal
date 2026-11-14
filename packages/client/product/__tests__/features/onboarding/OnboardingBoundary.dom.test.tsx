import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_ONBOARDING_ANSWERS,
  type OnboardingState,
} from '@repo/api-contracts';
import { OnboardingBoundary } from '@/features/onboarding/OnboardingBoundary';
import { OnboardingCanvas } from '@/features/onboarding/ui/OnboardingCanvasView';
import { OnboardingTasks } from '@/features/onboarding/ui/OnboardingTasks';
import {
  endOnboardingReplay,
  replayOnboarding,
} from '@/features/onboarding/dev/onboardingReplay';
import { act } from '@testing-library/react';
import type { LocalAiHost } from '@/platform';
import { CONTROL_ROW_INSET, WORK_SURFACE_GUTTER } from '@/shared/app-shell';

const transport = vi.hoisted(() => ({ get: vi.fn(), complete: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn(), complete: vi.fn() }));
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  trackProduct: analytics.track,
  bindProductTracker: () => analytics.complete,
}));
vi.mock('@/shared/api/client', () => ({
  apiClient: { onboarding: transport },
}));
const host = vi.hoisted(() => ({
  localAi: undefined as
    | Pick<LocalAiHost, 'prepareProvider' | 'connectProvider'>
    | undefined,
}));
vi.mock('@/platform/clientHostRegistry', () => ({ getClientHost: () => host }));

type Pending = Extract<OnboardingState, { status: 'pending' }>;
const pending = (
  step: Pending['currentStep'] = 'role',
  answers: Partial<Pending['answers']> = {},
): Pending => ({
  status: 'pending',
  version: 1,
  revision: 0,
  currentStep: step,
  answers: { ...EMPTY_ONBOARDING_ANSWERS, ...answers },
});
const completed: OnboardingState = {
  status: 'completed',
  version: 1,
  revision: 1,
  answers: { ...EMPTY_ONBOARDING_ANSWERS },
  completedAt: '2026-10-01T12:00:00.000Z',
};
const ROLE = 'What do you design most days?';
const SOURCE = 'How did you find Crystal?';

beforeEach(() => {
  host.localAi = undefined;
  transport.get.mockReset();
  transport.complete.mockReset();
  analytics.track.mockClear();
  analytics.complete.mockClear();
  localStorage.clear();
});
afterEach(() => {
  endOnboardingReplay();
  cleanup();
});

/** The boundary with what the editor mounts from it: the canvas stack and the Tasks card. */
function product() {
  return (
    <>
      <div data-testid='product'>Crystal product</div>
      <OnboardingTasks />
      <OnboardingCanvas />
    </>
  );
}

function setup(userId = 'first', client?: QueryClient, blocking = true) {
  const queryClient =
    client ??
    new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (id: string) => (
    <QueryClientProvider client={queryClient}>
      <OnboardingBoundary key={id} userId={id} blocking={blocking}>
        {product()}
      </OnboardingBoundary>
    </QueryClientProvider>
  );
  const result = render(tree(userId));
  return {
    ...result,
    user: userEvent.setup(),
    switchAccount: (id: string) => result.rerender(tree(id)),
  };
}

describe('in-editor onboarding', () => {
  it('keeps Tasks expanded with a static heading', async () => {
    transport.get.mockResolvedValue(pending());
    const { user } = setup();
    const tasks = within(await screen.findByRole('region', { name: 'Tasks' }));
    const heading = tasks.getByRole('heading', { name: 'Tasks' });
    expect(within(heading).queryByRole('button')).toBeNull();
    await user.click(heading);
    expect(tasks.getAllByRole('listitem').length).toBeGreaterThan(0);
  });

  it('places zoom at the top-right of the canvas and resets it to 100%', async () => {
    transport.get.mockResolvedValue(pending());
    const { user } = setup();
    const zoom = await screen.findByRole('button', {
      name: 'Reset zoom, 100%',
    });
    expect(zoom.parentElement?.style.top).toBe(`${CONTROL_ROW_INSET}px`);
    expect(zoom.parentElement?.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);

    fireEvent.keyDown(window, { key: '+', metaKey: true });
    await waitFor(() =>
      expect(zoom.getAttribute('aria-label')).not.toBe('Reset zoom, 100%'),
    );
    await user.click(zoom);
    expect(zoom.getAttribute('aria-label')).toBe('Reset zoom, 100%');
  });

  it('does not restore cached answers while the fresh read is paused offline', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(['account-onboarding', 'first'], pending('role'));
    transport.get.mockResolvedValue({
      ...pending('discovery_source', { role: 'founder' }),
      revision: 4,
    });
    onlineManager.setOnline(false);
    try {
      setup('first', client);
      expect(screen.queryByText('Crystal product')).toBeNull();
      onlineManager.setOnline(true);
      expect(await screen.findByRole('heading', { name: SOURCE })).toBeTruthy();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('waits for the fresh server snapshot before showing a cached unfinished questionnaire', async () => {
    let resolve!: (state: OnboardingState) => void;
    transport.get.mockReturnValue(
      new Promise<OnboardingState>((done) => {
        resolve = done;
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(['account-onboarding', 'first'], pending('role'));
    setup('first', client);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    resolve({
      ...pending('discovery_source', { role: 'founder' }),
      revision: 4,
    });
    expect(await screen.findByRole('heading', { name: SOURCE })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: ROLE })).toBeNull();
  });

  it.each([{ status: 'not_required' }, completed])(
    'opens the product for $status without questions',
    async (state) => {
      transport.get.mockResolvedValue(state);
      setup();
      expect(await screen.findByText('Crystal product')).toBeTruthy();
      expect(screen.queryAllByRole('radio')).toHaveLength(0);
      expect(screen.queryByRole('region', { name: 'Tasks' })).toBeNull();
    },
  );

  it('runs inside the product, and finishing removes it without remounting the product', async () => {
    transport.get.mockResolvedValue(pending());
    transport.complete.mockResolvedValue(completed);
    const { user } = setup();
    await screen.findByRole('heading', { name: ROLE });
    const productNode = screen.getByTestId('product');
    expect(screen.getByRole('region', { name: 'Tasks' })).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: /Brand designer/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: SOURCE });
    // Number keys pick an answer and Enter continues.
    await user.keyboard('3');
    expect(
      screen
        .getByRole('radio', { name: /Friend or colleague/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: SOURCE })).toBeNull(),
    );
    expect(transport.complete).toHaveBeenCalledWith({
      version: 1,
      answers: {
        ...EMPTY_ONBOARDING_ANSWERS,
        role: 'graphic_designer',
        discoverySource: 'friends_colleagues',
      },
    });
    expect(screen.getByTestId('product')).toBe(productNode);
    expect(screen.queryByRole('region', { name: 'Tasks' })).toBeNull();
    expect(analytics.track.mock.calls).toEqual([
      [{ type: 'onboarding.step', step: 'role', status: 'succeeded' }],
      [
        {
          type: 'onboarding.step',
          step: 'discovery_source',
          status: 'succeeded',
        },
      ],
    ]);
    expect(analytics.complete.mock.calls).toEqual([
      [{ type: 'onboarding.step', step: 'complete', status: 'succeeded' }],
    ]);
  });

  it.each(['succeeded', 'failed'] as const)(
    'tracks the new Connect AI stage and final completion as %s without answers or provider details',
    async (status) => {
      const prepare = vi.fn();
      const connect = vi.fn();
      host.localAi = { prepareProvider: prepare, connectProvider: connect };
      transport.get.mockResolvedValue(pending());
      if (status === 'succeeded')
        transport.complete.mockResolvedValue(completed);
      else transport.complete.mockRejectedValue(new Error('offline'));
      const { user } = setup();
      await user.click(await screen.findByRole('radio', { name: /Founder/ }));
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await user.click(
        await screen.findByRole('radio', { name: /Newsletter/ }),
      );
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByRole('heading', { name: 'Connect your AI' });
      expect(transport.complete).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Set up later' }));
      await waitFor(() => expect(analytics.complete).toHaveBeenCalledTimes(2));
      expect(analytics.complete.mock.calls).toEqual([
        [{ type: 'onboarding.step', step: 'connect_ai', status }],
        [{ type: 'onboarding.step', step: 'complete', status }],
      ]);
      expect(analytics.track.mock.calls).toEqual([
        [{ type: 'onboarding.step', step: 'role', status: 'succeeded' }],
        [
          {
            type: 'onboarding.step',
            step: 'discovery_source',
            status: 'succeeded',
          },
        ],
      ]);
      expect(prepare).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
      if (status === 'failed')
        expect((await screen.findByRole('alert')).textContent).toMatch(
          /Could not save/,
        );
      else
        await waitFor(() =>
          expect(
            screen.queryByRole('heading', { name: 'Connect your AI' }),
          ).toBeNull(),
        );
    },
  );

  it('skipping a question records no answer for it', async () => {
    transport.get.mockResolvedValue(pending());
    transport.complete.mockResolvedValue(completed);
    const { user } = setup();
    await screen.findByRole('heading', { name: ROLE });
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await user.click(await screen.findByRole('radio', { name: /Newsletter/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(transport.complete).toHaveBeenCalledTimes(1));
    expect(transport.complete.mock.calls[0]![0].answers).toMatchObject({
      role: null,
      discoverySource: 'newsletter',
    });
  });

  it('resumes an account parked on a retired step at its first unanswered question', async () => {
    transport.get.mockResolvedValue(pending('goals', { role: 'founder' }));
    setup();
    expect(await screen.findByRole('heading', { name: SOURCE })).toBeTruthy();
  });

  it('returns to an earlier step from the Tasks card with its answer kept', async () => {
    transport.get.mockResolvedValue(pending());
    const { user } = setup();
    await user.click(await screen.findByRole('radio', { name: /Founder/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: SOURCE });
    await user.click(screen.getByRole('button', { name: 'Your role' }));
    expect(await screen.findByRole('heading', { name: ROLE })).toBeTruthy();
    expect(
      screen
        .getByRole('radio', { name: /Founder/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('offers retry on a failed initial read without opening the product', async () => {
    transport.get
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 'not_required' });
    const { user } = setup();
    await screen.findByRole('alert');
    expect(screen.queryByText('Crystal product')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Crystal product')).toBeTruthy();
  });

  it('reconciles a lost write response and does not blindly replay the completion', async () => {
    transport.get
      .mockResolvedValueOnce(pending('discovery_source', { role: 'founder' }))
      .mockResolvedValueOnce(completed);
    transport.complete.mockRejectedValueOnce(new Error('response lost'));
    const { user } = setup();
    await screen.findByRole('heading', { name: SOURCE });
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: SOURCE })).toBeNull(),
    );
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('keeps the answers and says so when the completion fails', async () => {
    transport.get.mockResolvedValue(
      pending('discovery_source', { role: 'founder' }),
    );
    transport.complete.mockRejectedValueOnce(new Error('offline'));
    const { user } = setup();
    await user.click(await screen.findByRole('radio', { name: /Search/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /Could not save/,
    );
    expect(
      screen
        .getByRole('radio', { name: /Search/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect(analytics.complete.mock.calls).toEqual([
      [{ type: 'onboarding.step', step: 'complete', status: 'failed' }],
    ]);
  });

  it('restores the local answers and step after remount without an API write', async () => {
    transport.get.mockResolvedValue(pending());
    const first = setup();
    await first.user.click(
      await screen.findByRole('radio', { name: /Product manager/ }),
    );
    await first.user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: SOURCE });
    first.unmount();
    const restored = setup();
    await screen.findByRole('heading', { name: SOURCE });
    await restored.user.click(
      screen.getByRole('button', { name: 'Your role' }),
    );
    expect(
      (
        await screen.findByRole('radio', { name: /Product manager/ })
      ).getAttribute('aria-checked'),
    ).toBe('true');
    expect(transport.complete).not.toHaveBeenCalled();
  });

  it('uses server completion instead of a stale local draft and removes the draft', async () => {
    transport.get
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(completed);
    const first = setup();
    await first.user.click(
      await screen.findByRole('radio', { name: /Founder/ }),
    );
    expect(
      localStorage.getItem('crystal:onboarding-draft:v1:first'),
    ).not.toBeNull();
    first.unmount();
    setup();
    expect(await screen.findByText('Crystal product')).toBeTruthy();
    expect(
      localStorage.getItem('crystal:onboarding-draft:v1:first'),
    ).toBeNull();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(transport.complete).not.toHaveBeenCalled();
  });

  it('loads another account instead of reusing its predecessor’s draft', async () => {
    transport.get
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(pending());
    const { user, switchAccount } = setup();
    await user.click(await screen.findByRole('radio', { name: /Founder/ }));
    switchAccount('second');
    await screen.findByRole('heading', { name: ROLE });
    await waitFor(() => expect(transport.get).toHaveBeenCalledTimes(2));
    expect(
      screen
        .getByRole('radio', { name: /Founder/ })
        .getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('replays a finished onboarding locally, without writing it to the server', async () => {
    transport.get.mockResolvedValue(completed);
    const { user } = setup();
    await screen.findByText('Crystal product');
    expect(screen.queryByRole('heading', { name: ROLE })).toBeNull();
    act(() => replayOnboarding());
    await user.click(await screen.findByRole('radio', { name: /Founder/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: SOURCE })).toBeNull(),
    );
    expect(transport.complete).not.toHaveBeenCalled();
    // A second replay starts over rather than resuming the first.
    act(() => replayOnboarding());
    expect(
      (await screen.findByRole('radio', { name: /Founder/ })).getAttribute(
        'aria-checked',
      ),
    ).toBe('false');
  });

  it('opens a Free product at once and starts the onboarding when the server says it is pending', async () => {
    let resolve!: (state: OnboardingState) => void;
    transport.get.mockReturnValue(
      new Promise<OnboardingState>((done) => {
        resolve = done;
      }),
    );
    setup('first', undefined, false);
    expect(screen.getByText('Crystal product')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: ROLE })).toBeNull();
    resolve(pending());
    expect(await screen.findByRole('heading', { name: ROLE })).toBeTruthy();
  });

  it('keeps a Free product open, without onboarding, when the server cannot be reached', async () => {
    transport.get.mockRejectedValue(new Error('offline'));
    setup('first', undefined, false);
    expect(screen.getByText('Crystal product')).toBeTruthy();
    await waitFor(() => expect(transport.get).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('heading', { name: ROLE })).toBeNull();
  });
});
