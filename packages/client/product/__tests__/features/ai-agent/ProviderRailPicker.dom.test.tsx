import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentCatalog, AgentModelSummary } from '@repo/api-contracts';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import { useDeviceAgentPreferences } from '@/features/ai-agent/core/stores/deviceAgentPreferences';
import { useNavigation } from '@/navigation/RouterProvider';
import { renderWithProductData } from '../../_test-utils';

const connectAgent = vi.fn();
const connectProvider = vi.fn();
const agentCatalog = vi.fn(async () => catalog);
let catalog: AgentCatalog;

vi.mock('@/platform/clientHostRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/clientHostRegistry')>()),
  getOptionalClientHost: () => ({ localAi: { agentCatalog } }),
}));

vi.mock('@/platform', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/platform')>();
  return {
    ...original,
    getClientHost: () => ({
      ...original.getClientHost(),
      localAi: { agentCatalog, connectAgent, connectProvider },
    }),
  };
});

const claudeEntry = { id: 'claude', displayName: 'Claude Code' };
const codexEntry = { id: 'codex', displayName: 'Codex' };
const geminiEntry = { id: 'acp:gemini', displayName: 'Gemini CLI' };

function setCatalog(...agents: object[]) {
  catalog = {
    registry: 'current',
    agents: agents.map((agent) => ({ tier: 'popular', ...agent })),
  } as unknown as AgentCatalog;
}

beforeEach(() => {
  setCatalog(claudeEntry, codexEntry, geminiEntry);
  agentCatalog.mockClear();
  connectAgent.mockReset().mockResolvedValue({ phase: 'not-signed-in' });
  connectProvider.mockReset().mockResolvedValue({ phase: 'connected' });
});
afterEach(() => {
  cleanup();
  useDeviceAgentPreferences.setState({ disabledAgents: [] });
});

const signedOut = {
  availability: 'unavailable',
  unavailableReason: 'agent.provider-not-authenticated',
} as const;

const device = (id: string, displayName: string, extra = {}) =>
  ({
    id,
    displayName,
    executionLocation: 'device',
    availability: 'available',
    ...extra,
  }) as AgentModelSummary;

const claude = device('device:claude-code-cli:sonnet', 'Claude Sonnet');
const claudeOpus = device('device:claude-code-cli:opus', 'Claude Opus');
const codex = device('device:codex-cli:gpt-sol-5', 'GPT Sol');
const gemini = device('device:acp:gemini:pro', 'Gemini Pro');
const crystal = {
  id: 'crystal:flash',
  displayName: 'Flash 3',
  executionLocation: 'crystal',
  availability: 'available',
} as AgentModelSummary;

function Route() {
  const { route } = useNavigation();
  return (
    <div role='note' aria-label='Route'>
      {route.screen === 'settings' ? `settings:${route.section}` : route.screen}
    </div>
  );
}

const pickerElement = (
  models: AgentModelSummary[],
  value: string,
  onChange: (id: string) => void,
  disabled = false,
) => (
  <>
    <AiModelSelect
      status='ready'
      models={models}
      value={value}
      onChange={onChange}
      disabled={disabled}
    />
    <Route />
  </>
);

async function renderPicker(
  models: AgentModelSummary[],
  value = claude.id,
  { expectRail = true, onChange = vi.fn() } = {},
) {
  const rendered = await renderWithProductData(
    pickerElement(models, value, onChange),
    { routed: true },
  );
  await waitFor(() => expect(agentCatalog).toHaveBeenCalled());
  await act(async () => {
    await agentCatalog.mock.results[0]!.value;
  });
  // The catalog has been applied: the picker is the rail (or, below the threshold, the list).
  await waitFor(() =>
    expect(trigger().getAttribute('aria-haspopup')).toBe(
      expectRail ? 'dialog' : 'listbox',
    ),
  );
  return { ...rendered, onChange };
}

const trigger = () => screen.getByRole('combobox', { name: 'AI model' });
const popover = () => screen.getByRole('dialog', { name: 'AI model' });
const rail = () => within(popover()).getByRole('group', { name: 'Providers' });
const dot = (root: ParentNode) =>
  root.querySelector('[data-picker-warning-dot]');

it('uses the monitor instead of an initial when the provider has no logo', async () => {
  await renderPicker([claude, codex, gemini], gemini.id);
  const mark = within(trigger()).getByRole('img', { name: 'Gemini CLI' });
  expect(mark.querySelector('svg')).toBeTruthy();
  expect(mark.textContent).toBe('');
});

it('uses the selected provider mark and the monitor while its image loads or fails', async () => {
  const iconUrl = 'https://cdn.example/gemini.svg';
  setCatalog(claudeEntry, codexEntry, { ...geminiEntry, iconUrl });
  const models = [claude, codex, gemini];
  const { rerender, onChange, user } = await renderPicker(models, codex.id);
  const mark = (name: string) => within(trigger()).getByRole('img', { name });
  expect(mark('Codex').querySelector('svg[fill="currentColor"]')).toBeTruthy();
  await user.click(trigger());
  await user.click(within(rail()).getByRole('button', { name: 'Gemini CLI' }));
  expect(mark('Codex')).toBeTruthy();
  await user.keyboard('{Escape}');

  rerender(pickerElement(models, gemini.id, onChange));
  const provider = mark('Gemini CLI');
  const logo = provider.querySelector('img')!;
  expect(logo.src).toBe(iconUrl);
  expect(provider.querySelector('svg')).toBeTruthy();
  fireEvent.load(logo);
  expect(provider.querySelector('svg')).toBeNull();
  fireEvent.error(logo);
  expect(provider.querySelector('img')).toBeNull();
  expect(provider.querySelector('svg')).toBeTruthy();
  expect(trigger().textContent).toBe('Gemini Pro');
});

it('omits a disabled agent even when its model is available', async () => {
  useDeviceAgentPreferences.getState().setDisabled('codex', true);
  const { user } = await renderPicker([claude, codex, gemini], claude.id, {
    expectRail: false,
  });
  await user.click(trigger());
  expect(screen.queryByRole('option', { name: /GPT Sol/ })).toBeNull();
  expect(screen.getByRole('option', { name: /Gemini Pro/ })).toBeTruthy();
});

it('gives more than two providers the rail, not the listbox, in rail order', async () => {
  const { user } = await renderPicker([claude, codex, gemini]);
  await user.click(trigger());
  expect(popover()).toBeTruthy();
  const tiles = within(rail()).getAllByRole('button');
  expect(tiles.map((tile) => tile.getAttribute('aria-label'))).toEqual([
    'Claude Code',
    'Codex',
    'Gemini CLI',
  ]);
  // The rail stays icon-only. Names remain available on hover and to screen readers.
  for (const tile of tiles) {
    expect(tile.title).toBe(tile.getAttribute('aria-label'));
    expect(tile.textContent).not.toContain(tile.title);
  }
  // No logo: the first letter, in the same tile.
  expect(tiles[2]!.textContent).toBe('G');
  expect(tiles.map((tile) => tile.getAttribute('aria-pressed'))).toEqual([
    'true',
    'false',
    'false',
  ]);
});

it('starts the provider pane with its model list and checks the selected model', async () => {
  const { user } = await renderPicker([claude, claudeOpus, codex, gemini]);
  await user.click(trigger());
  const pane = within(popover());
  const list = pane.getByRole('listbox', { name: 'Claude Code models' });
  expect(list.parentElement?.firstElementChild).toBe(list);
  expect(pane.queryByText(/via your .* sign-in/)).toBeNull();
  const options = pane.getAllByRole('option');
  expect(options.map((option) => option.textContent)).toEqual([
    'Claude Sonnet',
    'Claude Opus',
  ]);
  expect(options.map((option) => option.getAttribute('aria-selected'))).toEqual(
    ['true', 'false'],
  );
});

it('changes only the pane on a tile click, then picks a model and closes', async () => {
  const { user, onChange } = await renderPicker([claude, codex, gemini]);
  await user.click(trigger());
  expect(popover().querySelector('.h-60')?.contains(rail())).toBe(true);
  expect(rail().classList.contains('overflow-y-auto')).toBe(true);
  expect(
    within(popover())
      .getByRole('listbox')
      .parentElement?.classList.contains('overflow-y-auto'),
  ).toBe(true);
  await user.click(within(rail()).getByRole('button', { name: 'Codex' }));
  expect(popover()).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
  expect(
    within(rail())
      .getByRole('button', { name: 'Codex' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  const list = within(popover()).getByRole('listbox', { name: 'Codex models' });
  expect(list.parentElement?.firstElementChild).toBe(list);
  expect(within(popover()).queryByText(/via your .* sign-in/)).toBeNull();
  await user.click(within(popover()).getByRole('option', { name: /GPT Sol/ }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(codex.id);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes on Escape and on an outside click', async () => {
  const { user, onChange } = await renderPicker([claude, codex, gemini]);
  await user.click(trigger());
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(trigger());
  await user.click(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it('marks a terminal-only signed-out tile and shows its command, with no Reconnect', async () => {
  setCatalog(claudeEntry, codexEntry, {
    ...geminiEntry,
    everSignedIn: true,
    loginCommand: 'gemini',
    signInMethods: [],
  });
  const geminiDown = device(gemini.id, 'Gemini Pro', signedOut);
  const { user } = await renderPicker([claude, codex, geminiDown], gemini.id);
  await user.click(trigger());
  const tile = within(rail()).getByRole('button', { name: 'Gemini CLI' });
  expect(dot(tile)).not.toBeNull();
  expect(dot(within(rail()).getByRole('button', { name: 'Codex' }))).toBeNull();
  await user.click(tile);
  const pane = within(popover());
  expect(pane.getByText('You’ve been signed out')).toBeTruthy();
  expect(pane.getByText('gemini')).toBeTruthy();
  expect(pane.getByRole('button', { name: 'Copy command' })).toBeTruthy();
  expect(pane.queryByRole('button', { name: 'Reconnect' })).toBeNull();
});

it('gives a button-capable signed-out tile Reconnect and no command', async () => {
  setCatalog(
    claudeEntry,
    {
      ...codexEntry,
      everSignedIn: true,
      lastSignInMethod: 'subscription',
    },
    geminiEntry,
  );
  const { user } = await renderPicker([
    claude,
    device(codex.id, 'GPT Sol', signedOut),
    gemini,
  ]);
  await user.click(trigger());
  await user.click(within(rail()).getByRole('button', { name: 'Codex' }));
  const pane = within(popover());
  expect(pane.queryByRole('button', { name: 'Copy command' })).toBeNull();
  await user.click(pane.getByRole('button', { name: 'Reconnect' }));
  await waitFor(() =>
    expect(connectProvider).toHaveBeenCalledExactlyOnceWith(
      'codex',
      { action: 'start', method: 'subscription' },
      expect.any(AbortSignal),
    ),
  );
});

it('reads Reconnecting… on the pane’s action while its reconnect runs', async () => {
  setCatalog(
    claudeEntry,
    {
      ...codexEntry,
      everSignedIn: true,
      lastSignInMethod: 'subscription',
    },
    geminiEntry,
  );
  connectProvider.mockReturnValue(new Promise(() => undefined));
  const { user } = await renderPicker([
    claude,
    device(codex.id, 'GPT Sol', signedOut),
    gemini,
  ]);
  await user.click(trigger());
  await user.click(within(rail()).getByRole('button', { name: 'Codex' }));
  await user.click(
    within(popover()).getByRole('button', { name: 'Reconnect' }),
  );
  const pending = await within(popover()).findByRole('button', {
    name: 'Reconnecting…',
  });
  expect(pending.getAttribute('aria-disabled')).toBe('true');
  expect((pending as HTMLButtonElement).disabled).toBe(true);
  await user.click(pending);
  expect(connectProvider).toHaveBeenCalledTimes(1);
  // Another provider's pane keeps its own state.
  await user.click(within(rail()).getByRole('button', { name: 'Gemini CLI' }));
  expect(within(popover()).queryByText('Reconnecting…')).toBeNull();
});

it('explains an unavailable conversation model in its pane, with the provider’s models', async () => {
  setCatalog(
    { ...claudeEntry, unavailableMessage: 'Not on your plan.' },
    codexEntry,
    geminiEntry,
  );
  const { user } = await renderPicker([
    device(claude.id, 'Claude Sonnet', { availability: 'unavailable' }),
    claudeOpus,
    codex,
    gemini,
  ]);
  await user.click(trigger());
  const pane = within(popover());
  expect(pane.getByText('Not on your plan.')).toBeTruthy();
  expect(pane.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  expect(
    pane.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['Claude Opus']);
});

it('ends the rail with an AI Crystal tile that lists AI Crystal models', async () => {
  const { user, onChange } = await renderPicker([
    claude,
    codex,
    gemini,
    crystal,
  ]);
  await user.click(trigger());
  const tiles = within(rail()).getAllByRole('button');
  expect(tiles.map((tile) => tile.getAttribute('aria-label'))).toEqual([
    'Claude Code',
    'Codex',
    'Gemini CLI',
    'AI Crystal',
  ]);
  await user.click(tiles[3]!);
  await user.click(within(popover()).getByRole('option', { name: 'Flash 3' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(crystal.id);
});

it('opens on the AI Crystal pane for an AI Crystal selection, with its note', async () => {
  const down = { ...crystal, availability: 'unavailable' } as AgentModelSummary;
  const { user } = await renderPicker(
    [claude, codex, gemini, down],
    crystal.id,
  );
  await user.click(trigger());
  expect(
    within(rail())
      .getByRole('button', { name: 'AI Crystal' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  expect(within(popover()).getByText('Flash 3 is unavailable.')).toBeTruthy();
});

it('does not count AI Crystal toward the threshold', async () => {
  const { user } = await renderPicker([claude, codex, crystal], claude.id, {
    expectRail: false,
  });
  await user.click(trigger());
  expect(screen.getByRole('listbox')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('moves between tiles and rows with the arrow keys, and between rail and pane with Tab', async () => {
  const { user } = await renderPicker([claude, claudeOpus, codex, gemini]);
  await user.click(trigger());
  const tiles = within(rail()).getAllByRole('button');
  await waitFor(() => expect(document.activeElement).toBe(tiles[0]));
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(tiles[1]);
  await user.keyboard('{ArrowUp}{ArrowUp}');
  expect(document.activeElement).toBe(tiles[2]);
  await user.keyboard('{Home}');
  expect(document.activeElement).toBe(tiles[0]);
  await user.tab();
  const options = within(popover()).getAllByRole('option');
  expect(document.activeElement).toBe(options[0]);
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(options[1]);
  await user.keyboard('{Enter}');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('is inert when disabled', async () => {
  const { user } = await renderWithProductData(
    <AiModelSelect
      status='ready'
      models={[claude, codex, gemini]}
      value={claude.id}
      onChange={vi.fn()}
      disabled
    />,
    { routed: true },
  );
  await user.click(trigger());
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the text list’s pending Reconnect from restarting the sign-in', async () => {
  setCatalog({
    ...claudeEntry,
    everSignedIn: true,
    lastSignInMethod: 'subscription',
  });
  connectProvider.mockReturnValue(new Promise(() => undefined));
  const { user } = await renderPicker(
    [device(claude.id, 'Claude Sonnet', signedOut)],
    claude.id,
    { expectRail: false },
  );
  await user.click(trigger());
  await user.click(screen.getByRole('option', { name: 'Reconnect' }));
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  await user.click(trigger());
  await user.click(
    await screen.findByRole('option', { name: 'Reconnecting…' }),
  );
  expect(connectProvider).toHaveBeenCalledTimes(1);
});

it('shows no tile, label or rows for device models no agent owns', async () => {
  const plain = device('local-1', 'Plain local');
  const { user } = await renderPicker([claude, codex, gemini, plain]);
  await user.click(trigger());
  expect(within(rail()).getAllByRole('button')).toHaveLength(3);
  expect(within(popover()).queryByText(/Plain local/)).toBeNull();
  expect(
    within(popover()).queryByRole('listbox', { name: 'On this device' }),
  ).toBeNull();
});

it('marks only the tile that holds the reason for the trigger’s dot', async () => {
  // Codex is signed out, but the conversation runs on Claude: no tile has a dot.
  setCatalog(claudeEntry, { ...codexEntry, everSignedIn: true }, geminiEntry);
  const models = [claude, device(codex.id, 'GPT Sol', signedOut), gemini];
  const { user, rerender, onChange } = await renderPicker(models);
  await user.click(trigger());
  expect(dot(rail())).toBeNull();
  // Selecting the signed-out Codex model puts the reason, and the dot, on its tile.
  rerender(pickerElement(models, codex.id, onChange));
  expect(
    dot(within(rail()).getByRole('button', { name: 'Codex' })),
  ).not.toBeNull();
  expect(
    dot(within(rail()).getByRole('button', { name: 'Claude Code' })),
  ).toBeNull();
});

it('marks the AI Crystal tile when the selected AI Crystal model cannot run', async () => {
  const down = { ...crystal, availability: 'unavailable' } as AgentModelSummary;
  const { user } = await renderPicker(
    [claude, codex, gemini, down],
    crystal.id,
  );
  await user.click(trigger());
  expect(
    dot(within(rail()).getByRole('button', { name: 'AI Crystal' })),
  ).not.toBeNull();
  expect(
    dot(within(rail()).getByRole('button', { name: 'Claude Code' })),
  ).toBeNull();
});

it('is still the rail, with the letter, when a logo fails to load (offline)', async () => {
  setCatalog(claudeEntry, codexEntry, {
    ...geminiEntry,
    iconUrl: 'https://registry.example/gemini.svg',
  });
  const { user } = await renderPicker([claude, codex, gemini]);
  await user.click(trigger());
  const img = document.querySelector(
    'img[src="https://registry.example/gemini.svg"]',
  )!;
  await act(async () => {
    img.dispatchEvent(new Event('error'));
  });
  const tile = within(rail()).getByRole('button', { name: 'Gemini CLI' });
  expect(tile.textContent).toBe('G');
  expect(trigger().getAttribute('aria-haspopup')).toBe('dialog');
  expect(popover()).toBeTruthy();
});

it('opens from the trigger with ArrowDown and ArrowUp, like the text list', async () => {
  const { user } = await renderPicker([claude, codex, gemini]);
  trigger().focus();
  await user.keyboard('{ArrowDown}');
  expect(popover()).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.keyboard('{ArrowUp}');
  expect(popover()).toBeTruthy();
});

it('closes cleanly when disabled while open and does not reopen on re-enable', async () => {
  const models = [claude, codex, gemini];
  const onChange = vi.fn();
  const { user, rerender } = await renderPicker(models, claude.id, {
    onChange,
  });
  await user.click(trigger());
  rerender(pickerElement(models, claude.id, onChange, true));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  rerender(pickerElement(models, claude.id, onChange, false));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
});

it('falls back to the first pane when the shown provider leaves the list', async () => {
  const models = [
    claude,
    codex,
    gemini,
    device('device:acp:opencode:big', 'Big'),
  ];
  setCatalog(claudeEntry, codexEntry, geminiEntry, {
    id: 'acp:opencode',
    displayName: 'OpenCode',
  });
  const { user, rerender, onChange } = await renderPicker(models);
  await user.click(trigger());
  await user.click(within(rail()).getByRole('button', { name: 'OpenCode' }));
  rerender(
    pickerElement([claude, codex, gemini, crystal], claude.id, onChange),
  );
  const tiles = within(rail()).getAllByRole('button');
  expect(tiles.find((tile) => tile.tabIndex === 0)).toBe(
    within(rail()).getByRole('button', { name: 'Claude Code' }),
  );
  expect(within(popover()).getAllByRole('option')[0]!.textContent).toBe(
    'Claude Sonnet',
  );
});

it('opens Settings and closes the popover when the re-check finds a key-capable terminal agent still signed out', async () => {
  setCatalog(claudeEntry, codexEntry, {
    ...geminiEntry,
    everSignedIn: true,
    lastSignInMethod: 'terminal',
    loginCommand: 'gemini',
    signInMethods: [{ id: 'gemini-api-key', kind: 'api-key' }],
  });
  const { user } = await renderPicker(
    [claude, codex, device(gemini.id, 'Gemini Pro', signedOut)],
    claude.id,
  );
  await user.click(trigger());
  await user.click(within(rail()).getByRole('button', { name: 'Gemini CLI' }));
  await user.click(
    within(popover()).getByRole('button', { name: 'Reconnect' }),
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
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes the popover when Reconnect sends the user to Settings for an API key', async () => {
  setCatalog(
    { ...claudeEntry, everSignedIn: true, lastSignInMethod: 'api' },
    codexEntry,
    geminiEntry,
  );
  const { user } = await renderPicker([
    device(claude.id, 'Claude Sonnet', signedOut),
    codex,
    gemini,
  ]);
  await user.click(trigger());
  await user.click(
    within(popover()).getByRole('button', { name: 'Reconnect' }),
  );
  await waitFor(() =>
    expect(screen.getByRole('note', { name: 'Route' }).textContent).toBe(
      'settings:agents',
    ),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(connectProvider).not.toHaveBeenCalled();
});
