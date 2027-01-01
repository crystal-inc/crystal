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
  type AgentCatalog,
  type AgentSessionModelOption,
  type OnboardingState,
} from '@repo/api-contracts';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { useDeviceAgentPreferences } from '@/features/ai-agent/core/stores/deviceAgentPreferences';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { AGENT_LIST_MAX_HEIGHT } from '@/features/agent-apps/agentListScroll';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { OnboardingBoundary } from '@/features/onboarding/OnboardingBoundary';
import { OnboardingCanvas } from '@/features/onboarding/ui/OnboardingCanvasView';
import { OnboardingTasks } from '@/features/onboarding/ui/OnboardingTasks';
import { OnboardingToolBars } from '@/features/editor/templates/primary/OnboardingToolBars';
import { useOnboardingSession } from '@/features/onboarding/core/OnboardingSession';
import {
  endOnboardingReplay,
  replayOnboarding,
} from '@/features/onboarding/dev/onboardingReplay';
import { act } from '@testing-library/react';
import type { LocalAiHost, McpClientSetupHost } from '@/platform';
import type { McpSetupChoice } from '@repo/api-contracts/mcp-host/client-setup';
import { endDeviceSetupReplay } from '@/features/onboarding/device/useDeviceSetup';
import { RIGHT_PANEL_OFFSET } from '@/shared/app-shell';

const transport = vi.hoisted(() => ({ get: vi.fn(), complete: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn(), complete: vi.fn() }));
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  trackProduct: analytics.track,
  bindProductTracker: () => analytics.complete,
}));
vi.mock('@/shared/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/api/client')>()),
  apiClient: { onboarding: transport },
}));
const host = vi.hoisted(() => ({
  localAi: undefined as
    | Pick<
        LocalAiHost,
        | 'prepareProvider'
        | 'connectProvider'
        | 'agentCatalog'
        | 'prepareAgent'
        | 'connectAgent'
      >
    | undefined,
  mcp: undefined as
    { relayOrigin: string; clientSetup: McpClientSetupHost } | undefined,
}));
vi.mock('@/platform/clientHostRegistry', () => ({
  getClientHost: () => host,
  getOptionalClientHost: () => host,
}));
const privacy = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock(
  '@/features/analytics-privacy/analyticsPrivacy',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/analytics-privacy/analyticsPrivacy')
    >()),
    privacySettings: { update: privacy.update },
  }),
);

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
const SHARE = 'Build Crystal with us';

/** The last step of a new account's flow: answer whether it shares usage data. */
async function answerShareUsage(
  user: ReturnType<typeof userEvent.setup>,
  answer: 'Yes, let’s start' | 'Not now' = 'Not now',
) {
  await screen.findByRole('heading', { name: SHARE });
  await user.click(screen.getByRole('button', { name: answer }));
}

beforeEach(() => {
  host.localAi = undefined;
  host.mcp = undefined;
  transport.get.mockReset();
  transport.complete.mockReset();
  analytics.track.mockClear();
  analytics.complete.mockClear();
  privacy.update.mockReset();
  localStorage.clear();
});
afterEach(() => {
  endOnboardingReplay();
  endDeviceSetupReplay();
  cleanup();
});

/** The boundary with what the editor mounts from it: the canvas stack and the Tasks card. */
function product() {
  return (
    <>
      <div data-testid='product'>Crystal product</div>
      <OnboardingTasks />
      <OnboardingCanvas />
      <LeaveSetup />
    </>
  );
}

/** Leave the flow now, whatever step it is on. */
function LeaveSetup() {
  const session = useOnboardingSession();
  if (!session) return null;
  return (
    <>
      <button type='button' onClick={session.finish}>
        Leave setup
      </button>
      {harness.toolBars && <OnboardingToolBars session={session} />}
    </>
  );
}
/** The real tools row, for a test that drives its control. */
const harness = { toolBars: false };

const taskNames = () =>
  within(screen.getByRole('region', { name: 'Tasks' }))
    .getAllByRole('button')
    .map((row) => row.textContent);

function setup(
  userId = 'first',
  client?: QueryClient,
  blocking = true,
  agent?: AgentSessionService,
) {
  const queryClient =
    client ??
    new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (id: string) => (
    <QueryClientProvider client={queryClient}>
      <OverlayProvider>
        <OnboardingBoundary key={id} userId={id} blocking={blocking}>
          <AgentSessionProvider service={agent}>
            {product()}
          </AgentSessionProvider>
        </OnboardingBoundary>
      </OverlayProvider>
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
    const tasks = within(await screen.findByRole('region', { name: 'Tasks' }));
    const heading = tasks.getByRole('heading', { name: 'Tasks' });
    expect(within(heading).queryByRole('button')).toBeNull();
    await user.click(heading);
    expect(tasks.getAllByRole('listitem').length).toBeGreaterThan(0);

    const zoom = await screen.findByRole('button', {
      name: 'Reset zoom, 100%',
    });
    expect(zoom.parentElement?.style.top).toBe(`${RIGHT_PANEL_OFFSET}px`);
    expect(zoom.parentElement?.style.right).toBe(`${RIGHT_PANEL_OFFSET}px`);

    fireEvent.keyDown(window, { key: '+', metaKey: true });
    await waitFor(() =>
      expect(zoom.getAttribute('aria-label')).not.toBe('Reset zoom, 100%'),
    );
    await user.click(zoom);
    expect(zoom.getAttribute('aria-label')).toBe('Reset zoom, 100%');

    await user.click(screen.getByRole('radio', { name: /Brand designer/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: SOURCE });
    // Number keys pick an answer and Enter continues.
    await user.keyboard('5');
    expect(
      screen
        .getByRole('radio', { name: /Friend or colleague/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    await user.keyboard('{Enter}');

    await screen.findByRole('heading', { name: SHARE });
    expect(transport.complete).not.toHaveBeenCalled();
    await answerShareUsage(user, 'Yes, let’s start');
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: SHARE })).toBeNull(),
    );
    expect(privacy.update).toHaveBeenCalledWith({
      product: true,
      replay: true,
      diagnostics: true,
      rawMemory: false,
    });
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
    'tracks the Connect AI stage and final completion as %s without answers or provider details',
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
      await user.click(await screen.findByRole('radio', { name: /Reddit/ }));
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByRole('heading', { name: 'Connect agents' });
      expect(transport.complete).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await answerShareUsage(user);
      await waitFor(() => expect(analytics.complete).toHaveBeenCalledTimes(1));
      expect(analytics.complete.mock.calls).toEqual([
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
        [{ type: 'onboarding.step', step: 'connect_ai', status: 'succeeded' }],
      ]);
      expect(prepare).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
      if (status === 'failed')
        expect((await screen.findByRole('alert')).textContent).toMatch(
          /Could not save/,
        );
      else
        await waitFor(() =>
          expect(screen.queryByRole('heading', { name: SHARE })).toBeNull(),
        );
    },
  );

  it('starts with installed agents and adds an ACP agent through the shared catalog and connection dialog', async () => {
    let installed = false;
    let signedIn = false;
    let models: AgentSessionModelOption[] = [];
    const prepareAgent = vi.fn<NonNullable<LocalAiHost['prepareAgent']>>(
      async (_agentId, report) => {
        installed = true;
        report({ phase: 'ready' });
      },
    );
    const connectAgent = vi.fn<NonNullable<LocalAiHost['connectAgent']>>(
      async () => {
        signedIn = true;
        return { phase: 'connected' };
      },
    );
    const agentCatalog = vi.fn(async (): Promise<AgentCatalog> => ({
      registry: 'current',
      agents: [
        {
          id: 'codex',
          displayName: 'Codex',
          tier: 'popular',
          installed: 'user',
        },
        { id: 'claude', displayName: 'Claude Code', tier: 'popular' },
        {
          id: 'acp:cline',
          displayName: 'Cline',
          tier: 'popular',
          ...(installed
            ? {
                installed: 'crystal',
                signIn: signedIn ? 'signed-in' : 'not-signed-in',
                signInMethods: [
                  { id: 'oauth', name: 'Sign in with Cline', kind: 'agent' },
                ],
              }
            : {}),
        },
      ],
    }));
    host.localAi = {
      agentCatalog,
      prepareAgent,
      connectAgent,
      prepareProvider: vi.fn(),
      connectProvider: vi.fn(),
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const queries = createAgentMetadataQueries(client, {
      models: async () => ({ models, diagnostics: [] }),
      sessions: async () => [],
    });
    const { agent } = createTestProductServices();
    transport.get.mockResolvedValue(
      pending('discovery_source', { role: 'founder' }),
    );
    const { user, unmount } = setup('first', client, true, {
      ...agent,
      queries,
    });
    try {
      await user.click(await screen.findByRole('radio', { name: /Reddit/ }));
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByRole('heading', { name: 'Connect agents' });
      await waitFor(() => expect(agentCatalog).toHaveBeenCalled());
      await screen.findByRole('heading', { name: 'Codex' });
      expect(
        (await screen.findByRole('button', { name: 'Connect Codex' }))
          .textContent,
      ).toBe('Connect');
      expect(screen.queryByRole('heading', { name: 'Claude Code' })).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Cline' })).toBeNull();

      models = [
        {
          id: 'device:claude-code-cli:model',
          displayName: 'Claude',
          executionLocation: 'device',
          availability: 'available',
          vision: true,
        },
      ];
      await act(() => queries.invalidateModels());
      const connected = await screen.findByRole('status', {
        name: 'Claude Code connected',
      });
      expect(connected.textContent).toBe('Connected');
      expect(connected.closest('button')).toBeNull();
      expect(screen.queryByRole('switch')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Manage / })).toBeNull();

      act(() =>
        useDeviceAgentPreferences.getState().setDisabled('codex', true),
      );
      await user.click(screen.getByRole('button', { name: 'Enable Codex' }));
      expect(
        screen.getByRole('button', { name: 'Connect Codex' }),
      ).toBeTruthy();
      expect(screen.queryByRole('dialog')).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Add agents' }));
      const catalog = screen.getByRole('dialog', { name: 'Add agents' });
      expect(
        within(catalog).queryByRole('heading', { name: 'Codex' }),
      ).toBeNull();
      await user.type(within(catalog).getByRole('searchbox'), 'cline');
      expect(
        within(catalog).queryByRole('heading', { name: 'Claude Code' }),
      ).toBeNull();
      expect(prepareAgent).not.toHaveBeenCalled();

      await user.click(
        within(catalog).getByRole('button', { name: 'Install' }),
      );
      const connector = await screen.findByRole('dialog', {
        name: 'Connect Cline',
      });
      expect(prepareAgent).toHaveBeenCalledExactlyOnceWith(
        'acp:cline',
        expect.any(Function),
      );
      await user.click(
        await within(connector).findByRole('button', {
          name: 'Sign in with Cline',
        }),
      );
      expect(connectAgent).toHaveBeenCalledExactlyOnceWith(
        'acp:cline',
        'oauth',
        expect.any(AbortSignal),
      );
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: 'Connect Cline' }),
        ).toBeNull(),
      );
      expect(fireEvent.pointerDown(catalog, { button: 0 })).toBe(true);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(
        (await screen.findByRole('status', { name: 'Cline connected' }))
          .textContent,
      ).toBe('Connected');
      expect(screen.queryByRole('switch')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Manage / })).toBeNull();
      act(() =>
        useDeviceAgentPreferences.getState().setDisabled('acp:cline', true),
      );
      await user.click(screen.getByRole('button', { name: 'Enable Cline' }));
      expect(
        screen.getByRole('status', { name: 'Cline connected' }),
      ).toBeTruthy();
    } finally {
      unmount();
      useDeviceAgentPreferences.setState({ disabledAgents: [] });
      queries.dispose();
      client.clear();
    }
  });

  it('lists every installed agent in the scrolling list and the others behind Add agents', async () => {
    const installed = [
      'Gemini CLI',
      'Mistral Vibe',
      'Muse Code',
      'Grok Build',
      'OpenCode',
      'Cline',
      'Goose',
    ];
    const entry = (displayName: string) => ({
      id: `acp:${displayName.toLowerCase().replaceAll(' ', '-')}` as const,
      displayName,
      tier: 'popular' as const,
    });
    host.localAi = {
      agentCatalog: async (): Promise<AgentCatalog> => ({
        registry: 'current',
        agents: [
          ...installed.map((name) => ({
            ...entry(name),
            installed: 'user' as const,
          })),
          entry('Kilo'),
        ],
      }),
      prepareAgent: vi.fn(),
      connectAgent: vi.fn(),
      prepareProvider: vi.fn(),
      connectProvider: vi.fn(),
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const queries = createAgentMetadataQueries(client, {
      models: async () => ({ models: [], diagnostics: [] }),
      sessions: async () => [],
    });
    const { agent } = createTestProductServices();
    transport.get.mockResolvedValue(
      pending('discovery_source', { role: 'founder' }),
    );
    const { user, unmount } = setup('first', client, true, {
      ...agent,
      queries,
    });
    try {
      await user.click(await screen.findByRole('radio', { name: /Reddit/ }));
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      const first = await screen.findByRole('heading', { name: 'Gemini CLI' });
      const list = first.closest('[data-canvas-list]') as HTMLElement;
      expect(
        within(list)
          .getAllByRole('heading')
          .map((heading) => heading.textContent),
      ).toEqual(installed);
      expect(list.classList).toContain(AGENT_LIST_MAX_HEIGHT);
      expect(first.closest('[data-canvas-list-scroll]')).toBeTruthy();
      expect(
        screen.getByRole('button', { name: 'Connect Gemini CLI' }).textContent,
      ).toBe('Connect');
      expect(screen.queryByRole('heading', { name: 'Kilo' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Add agents' }));
      expect(
        within(screen.getByRole('dialog', { name: 'Add agents' })).getByRole(
          'heading',
          { name: 'Kilo' },
        ),
      ).toBeTruthy();
    } finally {
      unmount();
      queries.dispose();
      client.clear();
    }
  });

  it('skipping a question records no answer for it', async () => {
    transport.get.mockResolvedValue(pending());
    transport.complete.mockResolvedValue(completed);
    const { user } = setup();
    await screen.findByRole('heading', { name: ROLE });
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await user.click(await screen.findByRole('radio', { name: /Reddit/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await answerShareUsage(user);
    await waitFor(() => expect(transport.complete).toHaveBeenCalledTimes(1));
    expect(transport.complete.mock.calls[0]![0].answers).toMatchObject({
      role: null,
      discoverySource: 'reddit',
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
    await answerShareUsage(user);
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: SHARE })).toBeNull(),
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
    await answerShareUsage(user);
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /Could not save/,
    );
    await user.click(screen.getByRole('button', { name: 'How you found us' }));
    expect(
      (await screen.findByRole('radio', { name: /Search/ })).getAttribute(
        'aria-checked',
      ),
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

/** A Mac with Claude Code and Codex installed, Cursor holding someone else's "crystal". */
function deviceHost(choice: McpSetupChoice | null = null) {
  const recorded: McpSetupChoice[] = [];
  const clientSetup = {
    state: vi.fn(async () => ({ offered: true, choice })),
    inspect: vi.fn(async () => ({
      entry: {
        name: 'crystal',
        url: 'http://127.0.0.1:23589/mcp',
        command:
          '/Applications/Crystal.app/Contents/Resources/local-ai/bin/node',
        args: [
          '/Applications/Crystal.app/Contents/Resources/local-ai/mcp.mjs',
          '--stdio',
          '--connection',
          '/Users/me/Library/Application Support/com.crystal.design/mcp/connection.json',
        ],
      },
      clients: [
        {
          client: 'claude-code' as const,
          installed: true,
          status: 'absent' as const,
          via: ['Conductor', 'T3 Code'],
        },
        {
          client: 'codex' as const,
          installed: true,
          status: 'configured' as const,
          via: [],
        },
        {
          client: 'cursor' as const,
          installed: true,
          status: 'conflict' as const,
          via: [],
        },
        {
          client: 'claude-desktop' as const,
          installed: false,
          status: 'absent' as const,
          via: [],
        },
        {
          client: 'vscode' as const,
          installed: false,
          status: 'absent' as const,
          via: [],
        },
        {
          client: 'gemini' as const,
          installed: true,
          status: 'absent' as const,
          via: [],
        },
        {
          client: 'windsurf' as const,
          installed: false,
          status: 'absent' as const,
          via: [],
        },
      ],
    })),
    apply: vi.fn(async (next: McpSetupChoice) => {
      recorded.push(next);
      choice = next;
      return next.mode === 'automatic'
        ? next.clients.map((client) => ({
            client,
            status: 'configured' as const,
          }))
        : [];
    }),
  };
  host.mcp = { relayOrigin: 'http://127.0.0.1:23589', clientSetup };
  return { clientSetup, recorded };
}

const AGENTS = 'Connect MCP';
const SEARCH = { timeout: 4000 };

describe('device agent setup', () => {
  it('runs once on a device after sign-in, finds the agent apps and adds Crystal to the ticked ones', async () => {
    transport.get.mockResolvedValue(completed);
    const { clientSetup, recorded } = deviceHost();
    const { user } = setup();
    expect(await screen.findByRole('heading', { name: AGENTS })).toBeTruthy();
    // Apps that run on Claude Code's settings are named with it: they get Crystal through it.
    const claude = await screen.findByRole(
      'checkbox',
      { name: 'Claude Code, Also in Conductor and T3 Code' },
      SEARCH,
    );
    const codex = screen.getByRole('checkbox', {
      name: /Codex, Already added/,
    });
    const cursor = screen.getByRole('checkbox', {
      name: /Grok Build/,
    });
    const gemini = screen.getByRole('checkbox', { name: /Gemini CLI/ });
    // Found apps are ticked; one holding another server is offered but never ticked.
    expect(claude.getAttribute('aria-checked')).toBe('true');
    expect(codex.getAttribute('aria-checked')).toBe('true');
    expect(gemini.getAttribute('aria-checked')).toBe('true');
    expect(cursor.getAttribute('aria-checked')).toBe('false');
    expect(cursor.hasAttribute('disabled')).toBe(true);
    await user.click(
      screen.getByRole('button', { name: 'Setup needed for Grok Build' }),
    );
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toBe('Crystal could not identify which server entry to manage.');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('checkbox', { name: /Windsurf/ })).toBeNull();
    await user.click(codex);
    await user.click(gemini);
    expect(codex.getAttribute('aria-checked')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Add to 1 app' }));
    expect(await screen.findByText('Added')).toBeTruthy();
    expect(recorded).toEqual([{ mode: 'automatic', clients: ['claude-code'] }]);
    await user.click(screen.getByRole('button', { name: 'Start designing' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: AGENTS })).toBeNull(),
    );
    expect(screen.getByText('Crystal product')).toBeTruthy();
    // A recorded choice is not overwritten by "later", and the account was not completed again.
    expect(recorded).toHaveLength(1);
    expect(transport.complete).not.toHaveBeenCalled();
    expect(clientSetup.inspect).toHaveBeenCalled();
  });

  it('follows the account questions as their last steps, and records later when left without a choice', async () => {
    const prepare = vi.fn();
    const connect = vi.fn();
    host.localAi = { prepareProvider: prepare, connectProvider: connect };
    const { clientSetup, recorded } = deviceHost();
    transport.get.mockResolvedValue(pending());
    transport.complete.mockResolvedValue(completed);
    const { user } = setup();
    await user.click(await screen.findByRole('radio', { name: /Founder/ }));
    // The apps are looked for while the questions are answered, so the step opens on them.
    await waitFor(() => expect(clientSetup.inspect).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('radio', { name: /Reddit/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Connect agents' });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: AGENTS });
    expect(taskNames()).toEqual([
      'Your role',
      'How you found us',
      'Connect agents',
      'Connect MCP',
      'Usage data',
    ]);
    expect(transport.complete).not.toHaveBeenCalled();
    expect(analytics.track.mock.calls.at(-1)).toEqual([
      { type: 'onboarding.step', step: 'connect_ai', status: 'succeeded' },
    ]);
    await screen.findByRole('checkbox', { name: /Claude Code/ }, SEARCH);
    await user.click(screen.getByRole('button', { name: 'Leave setup' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: AGENTS })).toBeNull(),
    );
    expect(transport.complete).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual([{ mode: 'later' }]);
    expect(screen.getByText('Crystal product')).toBeTruthy();
  });

  it('says so when no agent app is on the Mac, and looks again on request', async () => {
    transport.get.mockResolvedValue(completed);
    const { clientSetup } = deviceHost();
    const inspection = await clientSetup.inspect();
    clientSetup.inspect.mockImplementation(async () => ({
      ...inspection,
      clients: inspection.clients.map((client) => ({
        ...client,
        installed: false,
      })),
    }));
    const { user } = setup();
    expect(
      await screen.findByText(
        /No agent apps on this computer yet/,
        undefined,
        SEARCH,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    const calls = clientSetup.inspect.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Look again' }));
    await waitFor(() =>
      expect(clientSetup.inspect.mock.calls.length).toBeGreaterThan(calls),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Set up manually' }, SEARCH),
    );
    expect(await screen.findByRole('tab', { name: 'Other' })).toBeTruthy();
  });

  it('skipping the questions goes on to the device’s setup, and the answers are saved at its end', async () => {
    host.localAi = { prepareProvider: vi.fn(), connectProvider: vi.fn() };
    const { recorded } = deviceHost();
    transport.get.mockResolvedValue(pending());
    transport.complete.mockResolvedValue(completed);
    harness.toolBars = true;
    try {
      const { user } = setup();
      await user.click(await screen.findByRole('radio', { name: /Founder/ }));
      await user.click(screen.getByRole('button', { name: 'Skip questions' }));
      await screen.findByRole('heading', { name: 'Connect agents' });
      expect(transport.complete).not.toHaveBeenCalled();
      // Past the questions, the same control skips both agent steps at once.
      const tools = screen.getByRole('toolbar', { name: 'Editor tools' });
      await user.click(
        within(tools).getByRole('button', { name: 'Skip agents' }),
      );
      // Skipping the usage-data step from the tools row shares nothing.
      await screen.findByRole('heading', { name: SHARE });
      expect(transport.complete).not.toHaveBeenCalled();
      await user.click(within(tools).getByRole('button', { name: 'Skip' }));
      expect(privacy.update).toHaveBeenCalledWith({
        product: false,
        replay: false,
        diagnostics: false,
        rawMemory: false,
      });
      await waitFor(() => expect(transport.complete).toHaveBeenCalledTimes(1));
      expect(transport.complete.mock.calls[0]![0].answers.role).toBe('founder');
      expect(recorded).toEqual([{ mode: 'later' }]);
    } finally {
      harness.toolBars = false;
    }
  });

  it('shows each app one line with the address when set up by hand, and records it as manual', async () => {
    transport.get.mockResolvedValue(completed);
    const { recorded } = deviceHost();
    const { user } = setup();
    await screen.findByRole('checkbox', { name: /Claude Code/ }, SEARCH);
    await user.click(screen.getByRole('button', { name: 'Set up manually' }));
    expect(
      await screen.findByRole('heading', { name: 'Add Crystal yourself' }),
    ).toBeTruthy();
    expect(screen.getByRole('tablist', { name: 'Choose an app' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Claude' })).toBeNull();
    expect(screen.getByText(/^claude mcp add /).textContent).toBe(
      'claude mcp add --scope user --transport http crystal http://127.0.0.1:23589/mcp',
    );
    await user.click(
      screen.getByRole('tab', { name: 'Codex' }).querySelector('svg')!,
    );
    expect(screen.getByText(/^codex mcp add /).textContent).toBe(
      'codex mcp add crystal --url http://127.0.0.1:23589/mcp',
    );
    await user.click(screen.getByRole('button', { name: 'Copy command' }));
    expect(await navigator.clipboard.readText()).toBe(
      'codex mcp add crystal --url http://127.0.0.1:23589/mcp',
    );
    await user.click(screen.getByRole('tab', { name: 'Other' }));
    expect(JSON.parse(screen.getByText(/mcpServers/).textContent!)).toEqual({
      mcpServers: {
        crystal: { type: 'http', url: 'http://127.0.0.1:23589/mcp' },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Add Crystal yourself' }),
      ).toBeNull(),
    );
    expect(recorded).toEqual([{ mode: 'manual' }]);
  });

  it('replays a first user’s whole flow, questions then the device setup, recording nothing on leaving', async () => {
    host.localAi = { prepareProvider: vi.fn(), connectProvider: vi.fn() };
    const { recorded } = deviceHost({ mode: 'automatic', clients: ['codex'] });
    transport.get.mockResolvedValue(completed);
    const { user } = setup();
    await screen.findByText('Crystal product');
    expect(screen.queryByRole('heading', { name: ROLE })).toBeNull();
    act(() => replayOnboarding());
    await screen.findByRole('heading', { name: ROLE });
    expect(taskNames()).toEqual([
      'Your role',
      'How you found us',
      'Connect agents',
      'Connect MCP',
      'Usage data',
    ]);
    await user.click(screen.getByRole('button', { name: 'Leave setup' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: ROLE })).toBeNull(),
    );
    // The device's real choice is untouched, and nothing went to the server.
    expect(recorded).toEqual([]);
    expect(transport.complete).not.toHaveBeenCalled();
  });

  it('is not shown on a device that already chose, and the account flow then has no device steps', async () => {
    host.localAi = { prepareProvider: vi.fn(), connectProvider: vi.fn() };
    deviceHost({ mode: 'later' });
    transport.get.mockResolvedValue(pending());
    setup();
    await screen.findByRole('heading', { name: ROLE });
    expect(taskNames()).toEqual([
      'Your role',
      'How you found us',
      'Usage data',
    ]);
  });
});
