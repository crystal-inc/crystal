import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentCatalog, AgentModelSummary } from '@repo/api-contracts';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import { useNavigation } from '@/navigation/RouterProvider';
import { renderWithProductData } from '../../_test-utils';
import { AgentCatalogState, agentCatalogApplied } from './_agentCatalogState';

// An answer reaches the picker with it, not on a timer that a busy machine fires late.
notifyManager.setScheduler(queueMicrotask);

const connectAgent = vi.fn();
const connectProvider = vi.fn();
const agentCatalog = vi.fn(async () => catalog);
let catalog: AgentCatalog;
const localAi = () => ({ agentCatalog, connectAgent, connectProvider });

vi.mock('@/platform', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/platform')>();
  return {
    ...original,
    getClientHost: () => ({ ...original.getClientHost(), localAi: localAi() }),
  };
});

vi.mock('@/platform/clientHostRegistry', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/platform/clientHostRegistry')>();
  return {
    ...original,
    getOptionalClientHost: () => {
      const host = original.getOptionalClientHost();
      return host ? { ...host, localAi: localAi() } : null;
    },
  };
});

beforeEach(() => {
  catalog = { registry: 'current', agents: [] } as AgentCatalog;
  agentCatalog.mockClear();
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

const withProbes = (ui: ReactElement) => (
  <>
    {ui}
    <Route />
    <AgentCatalogState />
  </>
);

async function renderPicker(ui: ReactElement) {
  const view = await renderWithProductData(withProbes(ui), { routed: true });
  return {
    ...view,
    rerender: (nextUi: ReactElement) => view.rerender(withProbes(nextUi)),
  };
}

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
    <AiModelSelect
      status='ready'
      models={models}
      value='missing-cli'
      onChange={onChange}
    />,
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
      <AiModelSelect
        status='ready'
        models={models}
        value={value}
        onChange={onChange}
      />,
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
      status='ready'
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
        status='ready'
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

it('lists distinct model variants directly under their provider headings', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  await renderPicker(
    <AiModelSelect
      status='ready'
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
  expect(list.queryAllByText(/via your .* sign-in/)).toHaveLength(0);
  expect(list.getByText('Claude').nextElementSibling).toBe(
    list.getByRole('option', { name: 'Claude Sonnet' }),
  );
  expect(list.getByText('Codex').nextElementSibling).toBe(
    list.getByRole('option', { name: 'GPT-6.1 Sol' }),
  );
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
      status='ready'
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
      status='ready'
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
      status='ready'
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
    <AiModelSelect status='ready' models={[]} value='' onChange={onChange} />,
  );
  await agentCatalogApplied();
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
      status='ready'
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
  await agentCatalogApplied();
  await user.click(trigger());
  const list = within(screen.getByRole('listbox'));
  await list.findByText('Gemini');
  expect(list.getByText('You’ve been signed out')).toBeTruthy();
  expect(list.getByText('gemini')).toBeTruthy();
  expect(list.getByRole('button', { name: 'Copy command' })).toBeTruthy();
  expect(list.queryByRole('option', { name: 'Reconnect' })).toBeNull();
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
      status='ready'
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
      status='ready'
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

it('opens Settings → Agents when the re-check finds a key-capable terminal agent still signed out', async () => {
  catalog = {
    registry: 'current',
    agents: [
      { id: 'claude', displayName: 'Claude Code', tier: 'popular' },
      {
        id: 'acp:gemini',
        displayName: 'Gemini',
        tier: 'popular',
        everSignedIn: true,
        lastSignInMethod: 'terminal',
        loginCommand: 'gemini',
        signInMethods: [{ id: 'gemini-api-key', kind: 'api-key' }],
      },
    ],
  } as unknown as AgentCatalog;
  const { user } = await renderPicker(
    <AiModelSelect
      status='ready'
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
  await agentCatalogApplied();
  await user.click(trigger());
  await user.click(
    await within(screen.getByRole('listbox')).findByRole('option', {
      name: 'Reconnect',
    }),
  );
  await waitFor(() =>
    expect(connectAgent).toHaveBeenCalledWith(
      'acp:gemini',
      undefined,
      expect.any(AbortSignal),
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole('note', { name: 'Route' }).textContent).toBe(
      'settings:agents',
    ),
  );
});

it('marks the trigger and keeps the menu usable when the conversation model cannot run', async () => {
  const { user } = await renderPicker(
    <AiModelSelect
      status='ready'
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
  await waitFor(() => expect(dot(trigger())).not.toBeNull());
  expect(trigger().getAttribute('aria-disabled')).toBeNull();
  await user.click(trigger());
  expect(screen.getByRole('listbox')).toBeTruthy();
});

it('is inert only when the caller disables it', async () => {
  await renderPicker(
    <AiModelSelect
      status='ready'
      models={[]}
      value=''
      onChange={vi.fn()}
      disabled
    />,
  );
  expect(trigger().getAttribute('aria-disabled')).toBe('true');
});

it('checks a terminal-only agent once per open, not once per catalog refresh', async () => {
  catalog = {
    registry: 'current',
    agents: [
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
      status='ready'
      value=''
      onChange={vi.fn()}
      models={[
        {
          id: 'device:acp:gemini:pro',
          displayName: 'Gemini Pro',
          executionLocation: 'device',
          ...signedOut,
        } as AgentModelSummary,
      ]}
    />,
  );
  await agentCatalogApplied();
  await waitFor(() => expect(dot(trigger())).not.toBeNull());
  await user.click(trigger());
  await waitFor(() => expect(connectAgent).toHaveBeenCalledTimes(1));
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  await user.click(trigger());
  await waitFor(() => expect(connectAgent).toHaveBeenCalledTimes(2));
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    undefined,
    expect.any(AbortSignal),
  );
});

it('keeps today’s 8 px between the icon and the label, with or without the dot', async () => {
  const { rerender } = await renderPicker(
    <AiModelSelect
      status='ready'
      value='crystal'
      onChange={vi.fn()}
      models={[models[1]!]}
    />,
  );
  const plain = within(trigger()).getByLabelText('AI Crystal');
  expect(plain.classList.contains('mr-0.5')).toBe(true);
  expect(plain.parentElement!.classList.contains('mr-1.5')).toBe(true);
  rerender(
    <AiModelSelect
      status='ready'
      value='device:claude-code-cli:sonnet'
      onChange={vi.fn()}
      models={[claudeModel({ availability: 'unavailable' })]}
    />,
  );
  await agentCatalogApplied();
  const wrapper = within(trigger()).getByLabelText('Claude Code');
  expect(wrapper.querySelector('svg[fill="currentColor"]')).toBeTruthy();
  expect(wrapper.contains(dot(trigger()))).toBe(true);
  expect(wrapper.classList.contains('mr-0.5')).toBe(true);
  expect(wrapper.parentElement!.classList.contains('mr-1.5')).toBe(true);
});

it('shows the monitor when nothing is selected but models exist', async () => {
  await renderPicker(
    <AiModelSelect
      status='ready'
      value=''
      onChange={vi.fn()}
      models={[models[1]!]}
    />,
  );
  expect(trigger().textContent).toBe('Choose a model');
  expect(within(trigger()).queryByLabelText('AI Crystal')).toBeNull();
  expect(trigger().hasAttribute('data-has-leading-icon')).toBe(true);
  expect(dot(trigger())).toBeNull();
});

it.each(['loading', 'error'] as const)(
  'looks as before and offers no set-up while the models are %s',
  async (status) => {
    const { user } = await renderPicker(
      <AiModelSelect status={status} models={[]} value='' onChange={vi.fn()} />,
    );
    expect(trigger().textContent).toBe('Choose a model');
    expect(trigger().hasAttribute('data-has-leading-icon')).toBe(true);
    expect(dot(trigger())).toBeNull();
    expect(trigger().getAttribute('aria-disabled')).toBe('true');
    await user.click(trigger());
    expect(screen.queryByText('Set up your agents')).toBeNull();
  },
);

it('explains an unavailable conversation model in its provider’s group, with the models under it', async () => {
  const { user } = await renderPicker(
    <AiModelSelect
      status='ready'
      value='device:claude-code-cli:sonnet'
      onChange={vi.fn()}
      models={[
        claudeModel({
          availability: 'unavailable',
          unavailableReason: 'agent.process-startup-failed',
        }),
        claudeModel({
          id: 'device:claude-code-cli:opus',
          displayName: 'Claude Opus',
        }),
      ]}
    />,
  );
  await agentCatalogApplied();
  await user.click(trigger());
  const list = within(screen.getByRole('listbox'));
  expect(list.getByText('Claude')).toBeTruthy();
  expect(list.getByText('Claude Sonnet is unavailable.')).toBeTruthy();
  expect(list.getByRole('option', { name: 'Claude Opus' })).toBeTruthy();
  expect(list.queryByText('Reconnect')).toBeNull();
});

it.each([
  [
    'an AI Crystal model that is unavailable',
    'crystal',
    [{ ...models[1]!, availability: 'unavailable' }],
    'Same name is unavailable.',
  ],
  [
    'an AI Crystal model that is gone',
    'crystal:google-vertex:retired',
    [],
    'This model is no longer available. Start a new conversation.',
  ],
] as const)(
  'explains %s on the AI Crystal group',
  async (_name, value, list, reason) => {
    const { user } = await renderPicker(
      <AiModelSelect
        status='ready'
        value={value}
        onChange={vi.fn()}
        models={list as unknown as AgentModelSummary[]}
      />,
    );
    await waitFor(() => expect(dot(trigger())).not.toBeNull());
    await user.click(trigger());
    const menu = within(screen.getByRole('listbox'));
    // The group's own note line, right under its heading, as a device agent's reason is.
    expect(menu.getByText('AI Crystal').nextElementSibling).toBe(
      menu.getByText(reason),
    );
  },
);

it('explains an unavailable agentless device model on the local section', async () => {
  const { user } = await renderPicker(
    <AiModelSelect
      status='ready'
      value='missing-cli'
      onChange={vi.fn()}
      models={models}
    />,
  );
  await agentCatalogApplied();
  await user.click(trigger());
  expect(
    within(screen.getByRole('listbox')).getByText(
      'Missing CLI is unavailable.',
    ),
  ).toBeTruthy();
});

it('never runs Reconnect from a key typed on the closed picker', async () => {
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
  const onChange = vi.fn();
  const { user } = await renderPicker(
    <AiModelSelect
      status='ready'
      value=''
      onChange={onChange}
      models={[claudeModel(signedOut)]}
    />,
  );
  await agentCatalogApplied();
  await waitFor(() => expect(dot(trigger())).not.toBeNull());
  trigger().focus();
  await user.keyboard('r');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(connectProvider).not.toHaveBeenCalled();
  expect(connectAgent).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  // From the open menu it still runs.
  await user.click(trigger());
  await user.click(
    await within(screen.getByRole('listbox')).findByRole('option', {
      name: 'Reconnect',
    }),
  );
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
});

it('never opens Settings from a key typed on the closed no-agent picker', async () => {
  // The route outlives a render: start from one that is not Settings → Agents.
  window.history.replaceState(null, '', '/');
  const { user } = await renderPicker(
    <AiModelSelect status='ready' models={[]} value='' onChange={vi.fn()} />,
  );
  await agentCatalogApplied();
  const route = () => screen.getByRole('note', { name: 'Route' }).textContent;
  const before = route();
  trigger().focus();
  await user.keyboard('s');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(route()).toBe(before);
  expect(route()).not.toBe('settings:agents');
});

it('offers no set-up and shows no dot before the agent catalog answers', async () => {
  let answer!: (value: AgentCatalog) => void;
  agentCatalog.mockImplementationOnce(
    () => new Promise<AgentCatalog>((resolve) => (answer = resolve)),
  );
  const signedOutAgent = {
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
      status='ready'
      value=''
      onChange={vi.fn()}
      models={[claudeModel(signedOut)]}
    />,
  );
  await waitFor(() => expect(agentCatalog).toHaveBeenCalled());
  expect(dot(trigger())).toBeNull();
  await user.click(trigger());
  const menu = within(screen.getByRole('listbox'));
  expect(menu.queryByText('Set up your agents')).toBeNull();
  expect(menu.queryByText('You’ve been signed out')).toBeNull();
  await user.keyboard('{Escape}');
  await act(async () => answer(signedOutAgent));
  await waitFor(() => expect(dot(trigger())).not.toBeNull());
});
