import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_ONBOARDING_ANSWERS,
  type OnboardingState,
} from '@repo/api-contracts';
import { OnboardingBoundary } from '@/features/onboarding/OnboardingBoundary';

const transport = vi.hoisted(() => ({ get: vi.fn(), complete: vi.fn() }));
vi.mock('@/shared/api/client', () => ({
  apiClient: { onboarding: transport },
}));
const pending = (
  step: 'role' | 'goals' = 'role',
): Extract<OnboardingState, { status: 'pending' }> => ({
  status: 'pending',
  version: 1,
  revision: 0,
  currentStep: step,
  answers: { ...EMPTY_ONBOARDING_ANSWERS },
});
const completed: OnboardingState = {
  status: 'completed',
  version: 1,
  revision: 1,
  answers: { ...EMPTY_ONBOARDING_ANSWERS },
  completedAt: '2026-10-01T12:00:00.000Z',
};
beforeEach(() => {
  transport.get.mockReset();
  transport.complete.mockReset();
  localStorage.clear();
});
afterEach(cleanup);

function setup(userId = 'first') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (id: string) => (
    <QueryClientProvider client={queryClient}>
      <OnboardingBoundary key={id} userId={id}>
        <div>Crystal product</div>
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

describe('durable onboarding gate', () => {
  it('does not restore cached answers while the fresh read is paused offline', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(['account-onboarding', 'first'], pending('role'));
    transport.get.mockResolvedValue({ ...pending('goals'), revision: 4 });
    onlineManager.setOnline(false);
    try {
      render(
        <QueryClientProvider client={client}>
          <OnboardingBoundary userId='first'>
            <div>Crystal product</div>
          </OnboardingBoundary>
        </QueryClientProvider>,
      );
      expect(screen.queryAllByRole('radio')).toHaveLength(0);
      onlineManager.setOnline(true);
      expect(
        await screen.findByRole('heading', { name: 'What will you create?' }),
      ).toBeTruthy();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('waits for the fresh server snapshot before restoring a cached unfinished questionnaire', async () => {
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
    render(
      <QueryClientProvider client={client}>
        <OnboardingBoundary userId='first'>
          <div>Crystal product</div>
        </OnboardingBoundary>
      </QueryClientProvider>,
    );
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    resolve({ ...pending('goals'), revision: 4 });
    expect(
      await screen.findByRole('heading', { name: 'What will you create?' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: 'What’s your main role?' }),
    ).toBeNull();
  });

  it.each([{ status: 'not_required' }, completed])(
    'opens the product for $status without showing questions',
    async (state) => {
      transport.get.mockResolvedValue(state);
      setup();
      expect(await screen.findByText('Crystal product')).toBeTruthy();
      expect(screen.queryAllByRole('radio')).toHaveLength(0);
      expect(transport.complete).not.toHaveBeenCalled();
    },
  );

  it('holds product runtime until the last Skip has been acknowledged', async () => {
    transport.get.mockResolvedValue(pending('goals'));
    transport.complete.mockResolvedValue(completed);
    const { user } = setup();
    await screen.findByRole('heading', { name: 'What will you create?' });
    expect(screen.queryByText('Crystal product')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Crystal product')).toBeTruthy();
  });

  it('offers retry on a failed initial read without opening product', async () => {
    transport.get
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 'not_required' });
    const { user } = setup();
    await screen.findByRole('alert');
    expect(screen.queryByText('Crystal product')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Crystal product')).toBeTruthy();
  });

  it('reconciles a lost write response and does not blindly replay Skip', async () => {
    transport.get
      .mockResolvedValueOnce(pending('goals'))
      .mockResolvedValueOnce(completed);
    transport.complete.mockRejectedValueOnce(new Error('response lost'));
    const { user } = setup();
    await screen.findByRole('heading', { name: 'What will you create?' });
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Crystal product')).toBeTruthy();
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('keeps a failed draft if the server revision has not advanced', async () => {
    transport.get.mockResolvedValue(pending('goals'));
    transport.complete.mockRejectedValueOnce(new Error('offline'));
    const { user } = setup();
    await screen.findByRole('checkbox', { name: 'Something else' });
    await user.click(screen.getByRole('checkbox', { name: 'Something else' }));
    await user.type(
      await screen.findByRole('textbox', {
        name: 'What else would you like to do?',
      }),
      'Researcher',
    );
    await user.click(screen.getByRole('button', { name: 'Start creating' }));
    await screen.findByRole('alert');
    expect(screen.getByDisplayValue('Researcher')).toBeTruthy();
    expect(transport.complete).toHaveBeenCalledTimes(1);
  });

  it('restores the local answers and question after remount without an intermediate API write', async () => {
    transport.get.mockResolvedValue(pending());
    const first = setup();
    await first.user.click(await screen.findByRole('radio', { name: 'Other' }));
    await first.user.type(
      await screen.findByRole('textbox', { name: 'Your role' }),
      'UX researcher',
    );
    await first.user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', {
      name: 'Where did you first hear about Crystal?',
    });
    first.unmount();
    const restored = setup();
    await screen.findByRole('heading', {
      name: 'Where did you first hear about Crystal?',
    });
    await restored.user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByDisplayValue('UX researcher')).toBeTruthy();
    expect(transport.complete).not.toHaveBeenCalled();
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it('uses server completion instead of a stale local questionnaire and removes the draft', async () => {
    transport.get
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(completed);
    const first = setup();
    await first.user.click(await screen.findByRole('radio', { name: 'Other' }));
    await first.user.type(
      await screen.findByRole('textbox', { name: 'Your role' }),
      'UX researcher',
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
    expect(screen.queryByDisplayValue('UX researcher')).toBeNull();
    expect(transport.complete).not.toHaveBeenCalled();
  });

  it('loads another account instead of reusing its predecessor’s draft', async () => {
    transport.get
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(pending());
    const { user, switchAccount } = setup();
    await user.click(await screen.findByRole('radio', { name: 'Other' }));
    await user.type(
      await screen.findByRole('textbox', { name: 'Your role' }),
      'Previous user',
    );
    switchAccount('second');
    await screen.findByRole('heading', { name: 'What’s your main role?' });
    expect(screen.queryByDisplayValue('Previous user')).toBeNull();
    await waitFor(() => expect(transport.get).toHaveBeenCalledTimes(2));
  });
});
