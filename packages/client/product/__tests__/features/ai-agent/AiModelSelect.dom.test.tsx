import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentCatalog, AgentModelSummary } from '@repo/api-contracts';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import { useNavigation } from '@/navigation/RouterProvider';
import { renderWithProductData } from '../../_test-utils';

const connectAgent = vi.fn();
const connectProvider = vi.fn();
let catalog: AgentCatalog;

vi.mock('@/platform', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/platform')>();
  return {
    ...original,
    getClientHost: () => ({
      ...original.getClientHost(),
      localAi: {
        agentCatalog: async () => catalog,
        connectAgent,
        connectProvider,
      },
    }),
  };
});

beforeEach(() => {
  catalog = { registry: 'current', agents: [] } as AgentCatalog;
  connectAgent.mockReset().mockResolvedValue({ phase: 'not-signed-in' });
  connectProvider.mockReset().mockResolvedValue({ phase: 'connected' });
});
afterEach(cleanup);

function Route() {
  const { route } = useNavigation();
  return (
    <div role='note' aria-label='Route'>
      {route.screen === 'settings' ? `settings:${route.section}` : route.screen}
    </div>
  );
}

const renderPicker = (ui: ReactElement) =>
  renderWithProductData(
    <>
      {ui}
      <Route />
    </>,
    { routed: true },
  );

const dot = (root: ParentNode) =>
  root.querySelector('[data-picker-warning-dot]');

const models: AgentModelSummary[] = [
  {
    id: 'local',
    displayName: 'Same name',
    executionLocation: 'device',
    availability: 'available',
  },
  {
    id: 'crystal',
    displayName: 'Same name',
    executionLocation: 'crystal',
    availability: 'available',
  },
  {
    id: 'missing-cli',
    displayName: 'Missing CLI',
    executionLocation: 'device',
    availability: 'unavailable',
    unavailableReason: 'agent.executable-missing',
  },
];

it('groups equal model names, hides unavailable choices and labels the selected location', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = await renderPicker(
    <AiModelSelect models={models} value='missing-cli' onChange={onChange} />,
  );
  // Availability is the composer's notice, not a caption under the picker.
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = screen.getByRole('listbox');
  expect(within(list).queryByText('On this device')).toBeNull();
  expect(within(list).getByText('AI Crystal')).toBeTruthy();
  expect(
    within(list).getAllByRole('option', { name: 'Same name' }),
  ).toHaveLength(2);
  expect(
    within(list).queryByRole('option', { name: 'Missing CLI' }),
  ).toBeNull();
  await user.click(
    within(list).getAllByRole('option', { name: 'Same name' })[1]!,
  );
  expect(onChange).toHaveBeenCalledExactlyOnceWith('crystal');

  for (const [value, location, otherLocation] of [
    ['local', 'On this device', 'AI Crystal'],
    ['crystal', 'AI Crystal', 'On this device'],
  ] as const) {
    rerender(
      <AiModelSelect models={models} value={value} onChange={onChange} />,
    );
    const trigger = screen.getByRole('combobox', { name: 'AI model' });
    expect(within(trigger).getByLabelText(location)).toBeTruthy();
    expect(within(trigger).queryByLabelText(otherLocation)).toBeNull();
    expect(trigger.textContent).toBe('Same name');
  }
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('updates the empty local group for each diagnostic while the hosted model stays selected', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const hosted = [models[1]!];
  const { rerender } = await renderPicker(
    <AiModelSelect
      models={hosted}
      value='crystal'
      onChange={onChange}
      diagnostics={[
        { code: 'agent.device-required', message: 'Device required' },
      ]}
    />,
  );
  expect(screen.queryByText(/macOS/)).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = within(screen.getByRole('listbox'));
  expect(list.queryByText('On this device')).toBeNull();
  expect(screen.queryByText('Connect Codex')).toBeNull();
  expect(list.getByText('Available in the Crystal macOS app.')).toBeTruthy();
  expect(list.getAllByRole('option')).toHaveLength(1);
  expect(list.queryByText('Device required')).toBeNull();

  let previousNotice = 'Available in the Crystal macOS app.';
  for (const [code, message] of [
    ['agent.executable-missing', 'Install this provider’s CLI'],
    ['agent.provider-not-authenticated', 'Sign in'],
    ['agent.unsupported-version', 'Update'],
    ['agent.process-startup-failed', 'Could not start'],
  ] as const) {
    rerender(
      <AiModelSelect
        models={hosted}
        value='crystal'
        onChange={onChange}
        diagnostics={[{ code, message: 'Unavailable' }]}
      />,
    );
    expect(screen.queryByRole('status')).toBeNull();
    const options = within(screen.getByRole('listbox'));
    expect(options.getByText(new RegExp(message))).toBeTruthy();
    expect(options.queryByText(new RegExp(previousNotice))).toBeNull();
    expect(options.getAllByRole('option')).toHaveLength(1);
    expect(
      options.getByRole('option', { name: 'Same name', selected: true }),
    ).toBeTruthy();
    previousNotice = message;
  }
  expect(onChange).not.toHaveBeenCalled();
});

it('names local engines and their sign-in while preserving distinct model variants', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  await renderPicker(
    <AiModelSelect
      value='device:claude-code-cli:sonnet'
      onChange={onChange}
      models={[
        {
          id: 'device:claude-code-cli:sonnet',
          displayName: 'Claude Sonnet',
          executionLocation: 'device',
          availability: 'available',
        },
        {
          id: 'device:claude-code-cli:opus',
          displayName: 'Claude Opus',
          executionLocation: 'device',
          availability: 'available',
        },
        {
          id: 'device:codex-cli:gpt-6.1-sol',
          displayName: 'GPT-6.1 Sol',
          executionLocation: 'device',
          availability: 'available',
        },
      ]}
    />,
  );
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = within(screen.getByRole('listbox'));
  expect(list.getByText('Claude')).toBeTruthy();
  expect(list.getByText('Codex')).toBeTruthy();
  expect(list.getByText('via your Claude Code sign-in')).toBeTruthy();
  expect(list.getByText('via your Codex sign-in')).toBeTruthy();
  expect(list.getByRole('option', { name: 'Claude Sonnet' })).toBeTruthy();
  await user.click(list.getByRole('option', { name: 'Claude Opus' }));
  expect(onChange).toHaveBeenCalledWith('device:claude-code-cli:opus');
});

it('keeps a pinned release labelled while the newest permitted option changes', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const catalogue: AgentModelSummary[] = ['5.7', '5.8', '5.9'].map(
    (version) => ({
      id: `gpt-${version}-sol`,
      displayName: `GPT-${version} Sol`,
      executionLocation: 'crystal',
      availability: 'available',
    }),
  );
  const { rerender } = await renderPicker(
    <AiModelSelect
      models={catalogue}
      value='gpt-5.7-sol'
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole('combobox', { name: 'AI model' });
  expect(trigger.textContent).toContain('GPT-5.7 Sol');
  expect(within(trigger).getByLabelText('AI Crystal')).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
  await user.click(trigger);
  let list = within(screen.getByRole('listbox'));
  expect(
    list.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['GPT-5.9 Sol']);
  await user.click(list.getByRole('option', { name: 'GPT-5.9 Sol' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('gpt-5.9-sol');
  const updatedCatalogue: AgentModelSummary[] = [
    ...catalogue,
    {
      id: 'gpt-5.10-sol',
      displayName: 'GPT-5.10 Sol',
      executionLocation: 'crystal',
      availability: 'available',
    },
  ];
  rerender(
    <AiModelSelect
      models={updatedCatalogue}
      value='gpt-5.7-sol'
      onChange={onChange}
    />,
  );
  expect(trigger.textContent).toContain('GPT-5.7 Sol');
  await user.click(trigger);
  list = within(screen.getByRole('listbox'));
  expect(
    list.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['GPT-5.10 Sol']);
  expect(onChange).toHaveBeenCalledTimes(1);

  rerender(
    <AiModelSelect
      models={updatedCatalogue.map((model) =>
        model.id === 'gpt-5.9-sol'
          ? { ...model, availability: 'unavailable' }
          : model,
      )}
      value='gpt-5.7-sol'
      onChange={onChange}
      allowedModelIds={['gpt-5.7-sol', 'gpt-5.8-sol', 'gpt-5.9-sol']}
    />,
  );
  expect(trigger.textContent).toContain('GPT-5.7 Sol');
  expect(
    within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['GPT-5.8 Sol']);
  expect(onChange).toHaveBeenCalledExactlyOnceWith('gpt-5.9-sol');
});

const claudeModel = (extra: Partial<AgentModelSummary> = {}) =>
  ({
    id: 'device:claude-code-cli:sonnet',
    displayName: 'Claude Sonnet',
    executionLocation: 'device',
    availability: 'available',
    ...extra,
  }) as AgentModelSummary;

const signedOut = {
  availability: 'unavailable',
  unavailableReason: 'agent.provider-not-authenticated',
} as const;

const trigger = () => screen.getByRole('combobox', { name: 'AI model' });

it('offers only the set-up option, with no label and no dot, when no agent exists', async () => {
  const onChange = vi.fn();
  const { user } = await renderPicker(
    <AiModelSelect models={[]} value='' onChange={onChange} />,
  );
  expect(trigger().textContent).toBe('');
  expect(trigger().getAttribute('aria-disabled')).toBeNull();
  expect(dot(trigger())).toBeNull();
  await user.click(trigger());
  const options = within(screen.getByRole('listbox')).getAllByRole('option');
  expect(options.map((option) => option.textContent)).toEqual([
    'Set up your agents',
  ]);
  await user.click(options[0]!);
  expect(screen.getByRole('note', { name: 'Route' }).textContent).toBe(
    'settings:agents',
  );
  expect(onChange).not.toHaveBeenCalled();
});

it('shows the terminal fix of a signed-out agent and checks it again on open', async () => {
  catalog = {
    registry: 'current',
    agents: [
      { id: 'claude', displayName: 'Claude Code', tier: 'popular' },
      {
        id: 'acp:gemini',
        displayName: 'Gemini',
        tier: 'popular',
        everSignedIn: true,
        loginCommand: 'gemini',
        signInMethods: [],
      },
    ],
  } as unknown as AgentCatalog;
  const { user } = await renderPicker(
    <AiModelSelect
      value='device:claude-code-cli:sonnet'
      onChange={vi.fn()}
      models={[
        claudeModel(),
        {
          id: 'device:acp:gemini:pro',
          displayName: 'Gemini Pro',
          executionLocation: 'device',
          ...signedOut,
        } as AgentModelSummary,
      ]}
    />,
  );
  await waitFor(() => expect(catalog.agents).toHaveLength(2));
  await user.click(trigger());
  const list = within(screen.getByRole('listbox'));
  await list.findByText('Gemini');
  expect(list.getByText('You’ve been signed out')).toBeTruthy();
  expect(list.getByText('gemini')).toBeTruthy();
  expect(list.getByRole('button', { name: 'Copy command' })).toBeTruthy();
  expect(list.queryByRole('option', { name: 'Reconnect' })).toBeNull();
  expect(
    list.getByText('gemini').closest('.command-chip-on-inverted'),
  ).not.toBeNull();
  await waitFor(() =>
    expect(connectAgent).toHaveBeenCalledExactlyOnceWith(
      'acp:gemini',
      undefined,
      expect.any(AbortSignal),
    ),
  );
});

it('reconnects a signed-out button agent with its subscription sign-in', async () => {
  catalog = {
    registry: 'current',
    agents: [
      {
        id: 'claude',
        displayName: 'Claude Code',
        tier: 'popular',
        everSignedIn: true,
        lastSignInMethod: 'subscription',
      },
    ],
  } as unknown as AgentCatalog;
  const { user } = await renderPicker(
    <AiModelSelect
      value=''
      onChange={vi.fn()}
      models={[claudeModel(signedOut)]}
    />,
  );
  await waitFor(() => expect(dot(trigger())).not.toBeNull());
  await user.click(trigger());
  const list = within(screen.getByRole('listbox'));
  expect(list.getByText('You’ve been signed out')).toBeTruthy();
  await user.click(await list.findByRole('option', { name: 'Reconnect' }));
  await waitFor(() =>
    expect(connectProvider).toHaveBeenCalledExactlyOnceWith(
      'claude',
      { action: 'start', method: 'subscription' },
      expect.any(AbortSignal),
    ),
  );
  expect(connectAgent).not.toHaveBeenCalled();
});

it('opens Settings → Agents when Reconnect needs an API key', async () => {
  catalog = {
    registry: 'current',
    agents: [
      {
        id: 'claude',
        displayName: 'Claude Code',
        tier: 'popular',
        everSignedIn: true,
        lastSignInMethod: 'api',
      },
    ],
  } as unknown as AgentCatalog;
  const { user } = await renderPicker(
    <AiModelSelect
      value=''
      onChange={vi.fn()}
      models={[claudeModel(signedOut)]}
    />,
  );
  await user.click(trigger());
  await user.click(
    await within(screen.getByRole('listbox')).findByRole('option', {
      name: 'Reconnect',
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole('note', { name: 'Route' }).textContent).toBe(
      'settings:agents',
    ),
  );
  expect(connectProvider).not.toHaveBeenCalled();
});

it('marks the trigger and keeps the menu usable when the conversation model cannot run', async () => {
  const { user } = await renderPicker(
    <AiModelSelect
      value='device:claude-code-cli:sonnet'
      onChange={vi.fn()}
      models={[
        claudeModel({
          availability: 'unavailable',
          unavailableReason: 'agent.process-startup-failed',
        }),
      ]}
    />,
  );
  expect(dot(trigger())).not.toBeNull();
  expect(trigger().getAttribute('aria-disabled')).toBeNull();
  await user.click(trigger());
  expect(screen.getByRole('listbox')).toBeTruthy();
});

it('is inert only when the caller disables it', async () => {
  await renderPicker(
    <AiModelSelect models={[]} value='' onChange={vi.fn()} disabled />,
  );
  expect(trigger().getAttribute('aria-disabled')).toBe('true');
});
