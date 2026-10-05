import {
  act,
  waitFor,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import type { LocalAiHost, ProviderPreparationProgress } from '@/platform';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';

afterEach(cleanup);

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

it('groups equal display names by execution location and keeps unavailable selections visible', () => {
  const onChange = vi.fn();
  render(
    <AiModelSelect models={models} value='missing-cli' onChange={onChange} />,
  );
  expect(screen.getByRole('status').textContent).toContain('Zainstaluj CLI');
  fireEvent.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = screen.getByRole('listbox');
  expect(within(list).getByText('Na tym urządzeniu')).toBeTruthy();
  expect(within(list).getByText('AI Crystal')).toBeTruthy();
  expect(
    within(list).getAllByRole('option', { name: 'Same name' }),
  ).toHaveLength(2);
  expect(
    within(list).queryByRole('option', { name: 'Missing CLI' }),
  ).toBeNull();
  fireEvent.click(
    within(list).getAllByRole('option', { name: 'Same name' })[1]!,
  );
  expect(onChange).toHaveBeenCalledWith('crystal');
});

it('explains when a web or iOS host cannot execute local AI', () => {
  render(
    <AiModelSelect
      models={[models[1]!]}
      value='crystal'
      onChange={() => undefined}
      diagnostics={[
        { code: 'agent.device-required', message: 'Device required' },
      ]}
    />,
  );
  expect(screen.getByRole('status').textContent).toContain('macOS');
  expect(screen.queryByText('Connect Codex')).toBeNull();
  fireEvent.click(screen.getByRole('combobox', { name: 'AI model' }));
  expect(
    within(screen.getByRole('listbox')).getByText('Na tym urządzeniu'),
  ).toBeTruthy();
  expect(
    within(screen.getByRole('listbox')).getByText('AI Crystal'),
  ).toBeTruthy();
});

it.each([
  ['agent.executable-missing', 'Zainstaluj CLI'],
  ['agent.provider-not-authenticated', 'Zaloguj się'],
  ['agent.unsupported-version', 'Zaktualizuj'],
] as const)(
  'shows local %s diagnostics while Crystal AI remains selected',
  (code, message) => {
    render(
      <AiModelSelect
        models={[models[1]!]}
        value='crystal'
        onChange={() => undefined}
        diagnostics={[{ code, message: 'Unavailable' }]}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain(message);
  },
);

it.each(['Codex', 'Claude Code'])(
  'opening the %s connector prepares its tool and displays download progress and readiness',
  async (name) => {
    const user = userEvent.setup();
    let progress: ((progress: ProviderPreparationProgress) => void) | undefined;
    let finish: (() => void) | undefined;
    const preparation: Pick<LocalAiHost, 'prepareProvider'> = {
      prepareProvider: async (provider, report) => {
        expect(provider).toBe(name === 'Codex' ? 'codex' : 'claude');
        progress = report;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
    };
    render(
      <StrictMode>
        <AiModelSelect
          models={models}
          value=''
          onChange={() => undefined}
          prepareProvider={preparation.prepareProvider}
        />
      </StrictMode>,
    );
    await user.click(screen.getByText(`Connect ${name}`));
    await waitFor(() => expect(progress).toBeDefined());
    act(() =>
      progress!({ phase: 'downloading', receivedBytes: 50, totalBytes: 100 }),
    );
    expect(
      screen
        .getByRole('progressbar', { name: `Downloading ${name}` })
        .getAttribute('value'),
    ).toBe('50');
    act(() => progress!({ phase: 'verifying' }));
    expect(screen.getByText(`Verifying ${name}…`)).toBeTruthy();
    expect(
      screen
        .getByRole('progressbar', { name: `Verifying ${name}` })
        .hasAttribute('value'),
    ).toBe(false);
    await act(async () => {
      progress!({ phase: 'ready' });
      finish!();
    });
    expect(screen.getByText(`${name} is ready to connect.`)).toBeTruthy();
  },
);

it('leaving a connector keeps preparation alive and returning shows the completed tool', async () => {
  const user = userEvent.setup();
  const listeners: Array<(progress: ProviderPreparationProgress) => void> = [];
  let finish: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const prepareProvider: NonNullable<LocalAiHost['prepareProvider']> = async (
    _provider,
    report,
  ) => {
    listeners.push(report);
    await pending;
    report({ phase: 'ready' });
  };
  const props = {
    models,
    value: '',
    onChange: () => undefined,
    prepareProvider,
  };
  const first = render(<AiModelSelect {...props} />);
  await user.click(screen.getByText('Connect Codex'));
  await waitFor(() => expect(listeners).toHaveLength(1));
  first.unmount();
  const next = render(<AiModelSelect {...props} />);
  await user.click(screen.getByText('Connect Codex'));
  await waitFor(() => expect(listeners).toHaveLength(2));
  await act(async () => {
    finish!();
  });
  expect(screen.getByText('Codex is ready to connect.')).toBeTruthy();
  next.unmount();
});

it('an out-of-space preparation failure stays inline at the selected connector', async () => {
  const user = userEvent.setup();
  render(
    <AiModelSelect
      models={models}
      value=''
      onChange={() => undefined}
      prepareProvider={async () => {
        throw new Error('PROVIDER_INSUFFICIENT_SPACE');
      }}
    />,
  );
  await user.click(screen.getByText('Connect Claude Code'));
  const error = await screen.findByRole('alert');
  expect(error.textContent).toContain(
    'There isn’t enough free space for Claude Code',
  );
  expect(error.closest('details')?.querySelector('summary')?.textContent).toBe(
    'Connect Claude Code',
  );
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});

it.each(['codex', 'claude'] as const)(
  'continues %s Connect after preparation only while its connector stays open, and accepts explicit API input',
  async (provider) => {
    const providerName = provider === 'codex' ? 'Codex' : 'Claude Code';
    const keyLabel =
      provider === 'codex' ? 'OpenAI API key' : 'Anthropic API key';
    const user = userEvent.setup();
    let finish: (() => void) | undefined;
    const prepareProvider = async () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      });
    const calls: unknown[] = [];
    let expired = false;
    const connectProvider: NonNullable<LocalAiHost['connectProvider']> = async (
      selectedProvider,
      request,
    ) => {
      calls.push({ provider: selectedProvider, request });
      if (expired) return { phase: 'cancelled' };
      return { phase: 'connected', method: request.method, accountLabel: null };
    };
    render(
      <AiModelSelect
        models={models}
        value=''
        onChange={() => undefined}
        prepareProvider={prepareProvider}
        connectProvider={connectProvider}
      />,
    );
    const connector = within(
      screen.getByText(`Connect ${providerName}`).closest('details')!,
    );
    await user.click(screen.getByText(`Connect ${providerName}`));
    await user.click(
      connector.getByRole('button', { name: 'Connect with subscription' }),
    );
    await user.click(screen.getByText(`Connect ${providerName}`));
    await act(async () => finish!());
    expect(calls).toEqual([]);
    await user.click(screen.getByText(`Connect ${providerName}`));
    await user.click(connector.getByLabelText('Direct API'));
    await user.type(connector.getByLabelText(keyLabel), 'fixture-key');
    await user.click(
      connector.getByRole('button', { name: 'Connect with API' }),
    );
    await screen.findByText(`${providerName} connected with API.`);
    expect(calls).toEqual([
      {
        provider,
        request: { action: 'start', method: 'api', apiKey: 'fixture-key' },
      },
    ]);
    expect(connector.getByLabelText(keyLabel).getAttribute('value')).toBe('');
    expired = true;
    await user.click(connector.getByLabelText('Subscription'));
    await user.click(
      connector.getByRole('button', { name: 'Connect with subscription' }),
    );
    expect((await screen.findByRole('alert')).textContent).toBe(
      `${providerName} sign-in ended. Try again.`,
    );
    expect(
      connector
        .getByRole('button', { name: 'Connect with subscription' })
        .hasAttribute('disabled'),
    ).toBe(false);
  },
);

it('shows credential-store access failure separately from a failed Claude sign-in', async () => {
  const user = userEvent.setup();
  render(
    <AiModelSelect
      models={models}
      value=''
      onChange={() => undefined}
      prepareProvider={async () => undefined}
      connectProvider={async () => {
        throw new Error('LOCAL_AI_AUTH_STORE_UNAVAILABLE');
      }}
    />,
  );
  await user.click(screen.getByText('Connect Claude Code'));
  const connector = within(
    screen.getByText('Connect Claude Code').closest('details')!,
  );
  await user.click(
    connector.getByRole('button', { name: 'Connect with subscription' }),
  );
  expect((await connector.findByRole('alert')).textContent).toBe(
    'Claude Code credential store is unavailable. Check storage access and try again.',
  );
});

it('announces browser sign-in only after the native host opens the browser', async () => {
  const user = userEvent.setup();
  let browserOpened!: () => void;
  let finish!: () => void;
  render(
    <AiModelSelect
      models={models}
      value=''
      onChange={() => undefined}
      prepareProvider={async () => undefined}
      connectProvider={async (
        _provider,
        _request,
        _signal,
        onBrowserOpened,
      ) => {
        browserOpened = () => onBrowserOpened?.();
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return { phase: 'cancelled' };
      }}
    />,
  );
  await user.click(screen.getByText('Connect Claude Code'));
  const connector = within(
    screen.getByText('Connect Claude Code').closest('details')!,
  );
  await user.click(
    connector.getByRole('button', { name: 'Connect with subscription' }),
  );
  expect(
    await connector.findByText('Starting Claude Code sign-in…'),
  ).toBeTruthy();
  expect(
    connector.queryByText('Complete Claude Code sign-in in your browser…'),
  ).toBeNull();
  await act(async () => browserOpened());
  expect(
    connector.getByText('Complete Claude Code sign-in in your browser…'),
  ).toBeTruthy();
  await act(async () => finish());
});
