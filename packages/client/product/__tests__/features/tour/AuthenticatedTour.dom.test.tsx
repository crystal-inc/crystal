import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TourProgress } from '@repo/api-contracts';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import { AuthenticatedTour } from '@/features/tour/AuthenticatedTour';
import type {
  TourAccount,
  TourDefinitions,
  TourStep,
} from '@/features/tour/core/tour.types';
import { endTourReplay, replayTour } from '@/features/tour/dev/tourReplay';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { LiveModeSwitch } from '@/features/editor/ui/live-mode/LiveModeSwitch';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

const transport = vi.hoisted(() => ({ get: vi.fn(), markSeen: vi.fn() }));
vi.mock('@/shared/api/client', () => ({
  createAccountApiClient: () => ({ tour: transport }),
}));
vi.mock('@/features/auth/core/authServices', () => ({
  useAuthServices: () => ({ session: {} }),
}));
vi.mock('@/features/auth/core/hooks/useSession', () => ({
  useSession: () => ({ status: 'authenticated', principal: { userId: 'ada' } }),
}));
const account = vi.hoisted(() => ({
  current: { hasCapability: () => false, deviceAgent: false } as TourAccount,
}));
vi.mock('@/features/tour/core/useTourAccount', () => ({
  useTourAccount: () => account.current,
}));

/** An action the test performs, read through a hook like a real step's `useDone`. */
const action = (() => {
  let done = false;
  const listeners = new Set<() => void>();
  return {
    set(next: boolean) {
      done = next;
      for (const listener of [...listeners]) listener();
    },
    useDone: () =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => done,
      ),
  };
})();

const step = (id: string, extra: Partial<TourStep> = {}): TourStep => ({
  id,
  anchor: `#${id}`,
  title: `Title ${id}`,
  body: `Body ${id}`,
  ...extra,
});
const definitions: TourDefinitions = {
  intro: { track: 'main', release: 1, steps: [step('first'), step('second')] },
  announcements: [{ track: 'main', release: 2, steps: [step('split')] }],
};

function anchor(id: string): HTMLElement {
  const element = document.createElement('button');
  element.id = id;
  element.getBoundingClientRect = () => new DOMRect(10, 10, 40, 20);
  document.body.append(element);
  return element;
}

function show(
  tour: TourDefinitions,
  progress: TourProgress,
  beside: ReactNode = null,
) {
  transport.get.mockResolvedValue(progress);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <OverlayProvider>{children}</OverlayProvider>
    </QueryClientProvider>
  );
  return render(
    <>
      {beside}
      <AuthenticatedTour definitions={tour} />
    </>,
    { wrapper },
  );
}

beforeEach(() => {
  transport.get.mockReset();
  transport.markSeen.mockReset();
  transport.markSeen.mockImplementation(async ({ release }) => ({
    seen: { main: release },
  }));
  account.current = { hasCapability: () => false, deviceAgent: false };
  action.set(false);
});
afterEach(() => {
  act(() => endTourReplay());
  act(() => useEditingStore.setState({ nodeId: null }));
  cleanup();
  document.body.innerHTML = '';
});

describe('the tour', () => {
  it('gives a new account the intro once each step’s element is on screen, then records it', async () => {
    show(definitions, { seen: {} });
    await waitFor(() => expect(transport.get).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      anchor('first');
    });
    const first = await screen.findByRole('dialog', { name: 'Title first' });
    expect(first.textContent).toContain('1 of 2');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    act(() => {
      anchor('second');
    });
    // A pause between one card going and the next coming.
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(screen.queryByRole('dialog')).toBeNull();
    await screen.findByRole('dialog', { name: 'Title second' });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() =>
      expect(transport.markSeen).toHaveBeenCalledExactlyOnceWith({
        track: 'main',
        release: 2,
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('points past an inert copy of an element', async () => {
    const tour: TourDefinitions = {
      intro: { track: 'main', release: 1, steps: [step('first')] },
      announcements: [],
    };
    show(tour, { seen: {} });
    await waitFor(() => expect(transport.get).toHaveBeenCalled());

    // The loading surface's tools row, drawn inert while the file opens.
    const loading = document.createElement('div');
    loading.setAttribute('inert', '');
    document.body.append(loading);
    act(() => {
      loading.append(anchor('first'));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => loading.remove());
    act(() => {
      anchor('first');
    });
    await screen.findByRole('dialog', { name: 'Title first' });
  });

  it('counts a skipped tour as seen', async () => {
    anchor('first');
    show(definitions, { seen: {} });
    await screen.findByRole('dialog', { name: 'Title first' });
    fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }));
    await waitFor(() =>
      expect(transport.markSeen).toHaveBeenCalledExactlyOnceWith({
        track: 'main',
        release: 2,
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives an account past the intro only the newest release, and nothing once it is seen', async () => {
    anchor('first');
    anchor('split');
    show(definitions, { seen: { main: 1 } });
    await screen.findByRole('dialog', { name: 'Title split' });
    expect(screen.queryByText('1 of 1')).toBeNull();
    cleanup();

    show(definitions, { seen: { main: 2 } });
    await waitFor(() => expect(transport.get).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows nothing, and records nothing, without an answer or a step to show', async () => {
    anchor('first');
    transport.get.mockRejectedValue(new Error('offline'));
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <AuthenticatedTour definitions={definitions} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(transport.get).toHaveBeenCalled());
    cleanup();

    show(
      { intro: { track: 'main', release: 1, steps: [] }, announcements: [] },
      { seen: {} },
    );
    await waitFor(() => expect(transport.get).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(transport.markSeen).not.toHaveBeenCalled();
  });

  it('moves an action step on once the action is done, and skips one already done', async () => {
    const tour: TourDefinitions = {
      intro: {
        track: 'main',
        release: 1,
        steps: [
          step('open', { useDone: action.useDone }),
          step('again', { useDone: action.useDone }),
          step('last'),
        ],
      },
      announcements: [],
    };
    anchor('open');
    anchor('again');
    anchor('last');
    show(tour, { seen: {} });
    await screen.findByRole('dialog', { name: 'Title open' });
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();

    act(() => action.set(true));
    // The second step's action is already done as it comes up: it never shows.
    await screen.findByRole('dialog', { name: 'Title last' });
    expect(screen.queryByRole('dialog', { name: 'Title again' })).toBeNull();
  });

  it('waits while the user is pressing, editing text or in a modal, but not while answering it', async () => {
    const canvas = anchor('canvas');
    show(definitions, { seen: {} });
    // A press holds back a step about to appear…
    fireEvent.pointerDown(canvas);
    anchor('first');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.pointerUp(canvas);
    await screen.findByRole('dialog', { name: 'Title first' });
    // …but a step on screen stays through a click rather than flickering.
    fireEvent.pointerDown(canvas);
    expect(screen.getByRole('dialog', { name: 'Title first' })).toBeTruthy();
    fireEvent.pointerUp(canvas);

    act(() => useEditingStore.setState({ nodeId: 'text' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => useEditingStore.setState({ nodeId: null }));
    await screen.findByRole('dialog', { name: 'Title first' });

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    act(() => {
      document.body.append(modal);
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Title first' })).toBeNull(),
    );
    act(() => modal.remove());
    await screen.findByRole('dialog', { name: 'Title first' });

    const next = screen.getByRole('button', { name: 'Next' });
    fireEvent.pointerDown(next);
    expect(screen.getByRole('dialog', { name: 'Title first' })).toBeTruthy();
    fireEvent.pointerUp(next);
    fireEvent.click(next);
    expect(screen.queryByRole('dialog', { name: 'Title first' })).toBeNull();
  });

  it('answers the Live mode step by a click on the switch, leaving Live mode on', async () => {
    useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
    const tour: TourDefinitions = {
      intro: {
        track: 'main',
        release: 1,
        steps: [
          step('live', { anchor: '[aria-label="Live mode"]' }),
          step('first'),
        ],
      },
      announcements: [],
    };
    anchor('first');
    show(tour, { seen: {} }, <LiveModeSwitch />);
    const toggle = screen.getByRole('switch', { name: 'Live mode' });
    toggle.getBoundingClientRect = () => new DOMRect(10, 10, 44, 40);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    await screen.findByRole('dialog', { name: 'Title live' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(toggle);
    expect(screen.queryByRole('dialog', { name: 'Title live' })).toBeNull();
    await screen.findByRole('dialog', { name: 'Title first' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(useCanvasPreferencesStore.getState().programAnimation).toBe(true);

    // Past its step the switch is the user's again.
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('leaves out the steps an account cannot use', async () => {
    const tour: TourDefinitions = {
      intro: {
        track: 'main',
        release: 1,
        steps: [
          step('agent', { appliesTo: (a) => a.deviceAgent }),
          step('first'),
        ],
      },
      announcements: [],
    };
    anchor('agent');
    anchor('first');
    show(tour, { seen: {} });
    await screen.findByRole('dialog', { name: 'Title first' });
    expect(screen.queryByText('1 of 2')).toBeNull();
  });

  it('replays a tour from devtools without recording it', async () => {
    anchor('first');
    anchor('second');
    show(definitions, { seen: { main: 2 } });
    await waitFor(() => expect(transport.get).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => replayTour('intro'));
    await screen.findByRole('dialog', { name: 'Title first' });
    fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(transport.markSeen).not.toHaveBeenCalled();
  });
});
