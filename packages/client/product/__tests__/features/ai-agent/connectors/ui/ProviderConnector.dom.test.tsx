import {
  act,
  waitFor,
  cleanup,
  render,
  screen,
  within,
} from '@testing-library/react';
import { StrictMode, useState, type ComponentProps } from 'react';
import type { AcpAgentId, ManagedProvider } from '@repo/api-contracts';
import userEvent from '@testing-library/user-event';
import type { LocalAiHost, ProviderPreparationProgress } from '@/platform';
import { afterEach, expect, it } from 'vitest';
import type { AcpCatalogEntry } from '@/features/ai-agent/domain/deviceAgents';
import {
  acpConnectorDefinition,
  PROVIDER_CONNECTORS,
} from '@/features/ai-agent/connectors/catalog/definitions';
import { ProviderConnector } from '@/features/ai-agent/connectors/ui/ProviderConnector';
import { useProviderPreparation } from '@/features/ai-agent/connectors/core/hooks/useProviderPreparation';

afterEach(cleanup);

function ConnectorHarness<
  Provider extends ManagedProvider | AcpAgentId,
  Method extends string,
>({
  prepare,
  ...props
}: Omit<
  ComponentProps<typeof ProviderConnector<Provider, Method>>,
  'mode' | 'onClose' | 'preparation' | 'installing'
> & {
  prepare(
    provider: Provider,
    report: (progress: ProviderPreparationProgress) => void,
  ): Promise<void>;
}) {
  const { provider, name } = props.definition;
  const [open, setOpen] = useState(false);
  const preparation = useProviderPreparation(prepare, provider, name);
  return (
    <>
      <button
        type='button'
        onClick={() => {
          setOpen(true);
          void preparation.start();
        }}
      >
        Connect {name}
      </button>
      <ProviderConnector
        {...props}
        mode={open ? 'setup' : null}
        onClose={() => setOpen(false)}
        preparation={preparation}
        installing={false}
      />
    </>
  );
}

const connectorOf = (name: string) =>
  within(screen.getByRole('dialog', { name: `Connect ${name}` }));

function definition(provider: 'codex' | 'claude') {
  const value = PROVIDER_CONNECTORS.find(
    (entry) => entry.provider === provider,
  );
  if (!value) throw new Error('Missing provider connector definition');
  return value;
}

it.each(['Codex', 'Claude Code'])(
  'opening the %s connector prepares its tool and displays download progress and readiness',
  async (name) => {
    const user = userEvent.setup();
    let progress: ((progress: ProviderPreparationProgress) => void) | undefined;
    let finish: (() => void) | undefined;
    const prepare: NonNullable<LocalAiHost['prepareProvider']> = async (
      provider,
      report,
    ) => {
      expect(provider).toBe(name === 'Codex' ? 'codex' : 'claude');
      progress = report;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    render(
      <StrictMode>
        <ConnectorHarness
          definition={definition(name === 'Codex' ? 'codex' : 'claude')}
          prepare={prepare}
          connect={async () => ({ phase: 'cancelled' })}
        />
      </StrictMode>,
    );
    await user.click(screen.getByText(`Connect ${name}`));
    const dialog = screen.getByRole('dialog', { name: `Connect ${name}` });
    const panel = dialog.querySelector(
      '[data-dialog-surface]',
    )?.firstElementChild;
    const checking = connectorOf(name).getByRole('status');
    expect(checking.querySelector('svg.animate-spin')).toBeTruthy();
    expect(checking.querySelector('.sr-only')?.textContent).toBe(
      `Checking ${name}…`,
    );
    expect(connectorOf(name).queryByRole('radio')).toBeNull();
    await waitFor(() => expect(progress).toBeDefined());
    act(() =>
      progress!({ phase: 'downloading', receivedBytes: 50, totalBytes: 100 }),
    );
    expect(
      screen
        .getByRole('progressbar', { name: `Downloading ${name}` })
        .getAttribute('value'),
    ).toBe('50');
    const announcement = screen.getByRole('status');
    expect(announcement.textContent).toBe(`Downloading ${name}…`);
    const bar = screen.getByRole('progressbar', {
      name: `Downloading ${name}`,
    });
    expect(bar.getAttribute('aria-valuenow')).toBe('50');
    act(() =>
      progress!({ phase: 'downloading', receivedBytes: 60, totalBytes: 100 }),
    );
    expect(announcement.textContent).toBe(`Downloading ${name}…`);
    expect(bar.getAttribute('aria-valuenow')).toBe('60');
    act(() => progress!({ phase: 'verifying' }));
    expect(screen.getByText(`Verifying ${name}…`)).toBeTruthy();
    expect(
      screen
        .getByRole('progressbar', { name: `Verifying ${name}` })
        .hasAttribute('value'),
    ).toBe(false);
    act(() => progress!({ phase: 'ready' }));
    expect(connectorOf(name).queryByRole('radio')).toBeNull();
    await act(async () => {
      finish!();
    });
    expect(
      connectorOf(name).getByRole('radio', { name: 'Subscription' }),
    ).toBeTruthy();
    expect(screen.queryByText(`${name} is installed.`)).toBeNull();
    expect(
      dialog.querySelector('[data-dialog-surface]')?.firstElementChild,
    ).toBe(panel);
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
    definition: definition('codex'),
    prepare: prepareProvider,
    connect: async () => ({ phase: 'cancelled' }) as const,
  };
  const first = render(<ConnectorHarness {...props} />);
  await user.click(screen.getByText('Connect Codex'));
  await waitFor(() => expect(listeners).toHaveLength(1));
  first.unmount();
  const next = render(<ConnectorHarness {...props} />);
  await user.click(screen.getByText('Connect Codex'));
  await waitFor(() => expect(listeners).toHaveLength(2));
  await act(async () => {
    finish!();
  });
  expect(
    connectorOf('Codex').getByRole('radio', { name: 'Subscription' }),
  ).toBeTruthy();
  next.unmount();
});

it('shows an out-of-space preparation failure inside the connection dialog', async () => {
  const user = userEvent.setup();
  render(
    <ConnectorHarness
      definition={definition('claude')}
      prepare={async () => {
        throw new Error('PROVIDER_INSUFFICIENT_SPACE');
      }}
    />,
  );
  await user.click(screen.getByText('Connect Claude Code'));
  const error = await connectorOf('Claude Code').findByRole('alert');
  expect(error.textContent).toContain(
    'There isn’t enough free space for Claude Code',
  );
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});

it.each(['codex', 'claude'] as const)(
  'waits for %s preparation and accepts explicit API input after reopening',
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
      <ConnectorHarness
        definition={definition(provider)}
        prepare={prepareProvider}
        connect={connectProvider}
      />,
    );
    await user.click(screen.getByText(`Connect ${providerName}`));
    const firstConnector = connectorOf(providerName);
    expect(
      firstConnector.queryByRole('button', {
        name: 'Connect with subscription',
      }),
    ).toBeNull();
    await user.click(firstConnector.getByRole('button', { name: 'Close' }));
    await act(async () => finish!());
    expect(calls).toEqual([]);
    await user.click(screen.getByText(`Connect ${providerName}`));
    const connector = connectorOf(providerName);
    await user.click(connector.getByLabelText('Direct API'));
    await user.type(connector.getByLabelText(keyLabel), 'fixture-key');
    await user.click(
      connector.getByRole('button', { name: 'Connect with API' }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: `Connect ${providerName}` }),
      ).toBeNull(),
    );
    expect(calls).toEqual([
      {
        provider,
        request: { action: 'start', method: 'api', apiKey: 'fixture-key' },
      },
    ]);
    expired = true;
    await user.click(screen.getByText(`Connect ${providerName}`));
    const reopened = connectorOf(providerName);
    expect(reopened.getByLabelText(keyLabel).getAttribute('value')).toBe('');
    await user.click(reopened.getByLabelText('Subscription'));
    await user.click(
      reopened.getByRole('button', { name: 'Connect with subscription' }),
    );
    expect((await screen.findByRole('alert')).textContent).toBe(
      `${providerName} sign-in ended. Try again.`,
    );
    expect(
      reopened
        .getByRole('button', { name: 'Connect with subscription' })
        .hasAttribute('disabled'),
    ).toBe(false);
  },
);

it('shows credential-store access failure separately from a failed Claude sign-in', async () => {
  const user = userEvent.setup();
  render(
    <ConnectorHarness
      definition={definition('claude')}
      prepare={async () => undefined}
      connect={async () => {
        throw new Error('LOCAL_AI_AUTH_STORE_UNAVAILABLE');
      }}
    />,
  );
  await user.click(screen.getByText('Connect Claude Code'));
  const connector = connectorOf('Claude Code');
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
    <ConnectorHarness
      definition={definition('claude')}
      prepare={async () => undefined}
      connect={async (_provider, _request, _signal, onBrowserOpened) => {
        browserOpened = () => onBrowserOpened?.();
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return { phase: 'cancelled' };
      }}
    />,
  );
  await user.click(screen.getByText('Connect Claude Code'));
  const connector = connectorOf('Claude Code');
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

function acpDefinition(entry: Partial<AcpCatalogEntry> = {}) {
  return acpConnectorDefinition({
    id: 'acp:gemini',
    displayName: 'Gemini',
    tier: 'popular',
    ...entry,
  } as AcpCatalogEntry);
}

it('fills an ACP agent’s methods from its catalog entry: each agent method by name, then Direct API', () => {
  const definition = acpDefinition({
    signInMethods: [
      { id: 'api', name: 'Gemini API key', kind: 'api-key' },
      { id: 'oauth', name: 'Sign in with Google', kind: 'agent' },
      { id: 'terminal', name: 'Terminal', kind: 'terminal' },
    ],
  });
  expect(definition.methods).toEqual([
    {
      id: 'oauth',
      label: 'Sign in with Google',
      connectLabel: 'Sign in with Google',
    },
    {
      id: 'api',
      label: 'Direct API',
      connectLabel: 'Connect with API',
      takesApiKey: true,
    },
  ]);
  expect(definition.apiKeyLabel).toBe('Gemini API key');
  expect(definition.defaultMethod).toBe('oauth');
});

it('shows an ACP agent that signs in only in a terminal as a command line, with no method cards or button', async () => {
  const user = userEvent.setup();
  const prepareAgent: NonNullable<LocalAiHost['prepareAgent']> = async (
    _id,
    report,
  ) => report({ phase: 'ready' });
  render(
    <ConnectorHarness
      definition={acpConnectorDefinition({
        id: 'acp:opencode',
        displayName: 'OpenCode',
        tier: 'popular',
        loginCommand: 'opencode acp --login',
        signInMethods: [{ id: 'terminal', name: 'Terminal', kind: 'terminal' }],
      })}
      prepare={prepareAgent}
      connectAgent={async () => ({ phase: 'connected' })}
      terminalCommand='opencode acp --login'
    />,
  );
  await user.click(screen.getByText('Connect OpenCode'));
  expect(await screen.findByText('opencode acp --login')).toBeTruthy();
  expect(screen.getByText(/Run/)).toBeTruthy();
  expect(screen.queryByText('Connection method')).toBeNull();
  expect(screen.queryByRole('button', { name: /Connect|Sign in/ })).toBeNull();
});

it('puts the agent’s own message in an error line', async () => {
  const user = userEvent.setup();
  render(
    <ConnectorHarness
      definition={acpDefinition()}
      prepare={async (_id, report) => report({ phase: 'ready' })}
      connectAgent={async () => ({ phase: 'connected' })}
      unavailableMessage='Gemini could not start.'
    />,
  );
  await user.click(screen.getByText('Connect Gemini'));
  expect(screen.getByText('Gemini could not start.')).toBeTruthy();
});
