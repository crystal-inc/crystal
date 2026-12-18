import { AGENT_LIST_SCROLL } from '@/features/agent-apps/agentListScroll';
import { useRef, useState } from 'react';
import type {
  McpClientStatus,
  McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { ExternalLink } from '@repo/ui-kit/icons';
import { AppMark } from '@/shared/components/AppMark';
import { MCP_CONNECTION_STATUS } from './components/mcpConnectionStatus';
import {
  alsoIn,
  ClientMark,
  CLIENTS,
  isManualClient,
  MANUAL,
  POPULAR_CLIENTS,
} from '@/features/agent-apps/agentApps';
import {
  ManualInstructions,
  ManualInstructionPanel,
} from '@/features/agent-apps/ManualInstructionsPanel';
import {
  manualInstruction,
  type ManualInstruction,
} from '@/features/agent-apps/manualInstructions';
import { externalAgentConnections } from '@/features/agent-apps/externalAgentConnections';
import { mcpSetupProblem } from '@/features/agent-apps/mcpSetupProblem';
import {
  useAgentApps,
  useObservedAgentApps,
  useRefreshDeviceAgentSetup,
} from '@/features/agent-apps/queries/useDeviceAgentSetup';
import { getClientHost, type McpClientSetupHost } from '@/platform';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { AgentSettingsRow } from './components/AgentSettingsRow';
import { AddAgentsButton } from './components/AddAgentsButton';
import { AgentCatalogDialog } from './components/AgentCatalogDialog';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';

type ManualPanel = { name: string; instruction: ManualInstruction };
const TITLE = 'External MCP agents';
const ROW_CLASS = 'border-b border-[var(--dashboard-border-subtle)]';

/** The found apps, the popular ones first in their own order, the rest in the catalogue's. */
function ordered(found: readonly McpClientStatus[]) {
  const rank = (client: McpSetupClient) => {
    const index = POPULAR_CLIENTS.indexOf(client);
    return index === -1 ? POPULAR_CLIENTS.length : index;
  };
  return [...found].sort(
    (a, b) =>
      rank(a.client) - rank(b.client) ||
      CLIENTS[a.client].name.localeCompare(CLIENTS[b.client].name),
  );
}

/**
 * Crystal in the user's agent apps, any time after onboarding: the apps found on this Mac, the
 * popular ones first and the rest behind one click, added on one button or set up by hand.
 */
export function McpSettings() {
  const setup = getClientHost().mcp?.clientSetup;
  if (!setup)
    return (
      <SettingsSubsection title={TITLE}>
        <SettingsGroup>
          <div className='flex flex-col gap-0.5 py-4'>
            <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
              MCP is available on desktop
            </h2>
            <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              Connect Claude Code, Codex and other agent apps to Crystal for
              macOS.
            </p>
          </div>
        </SettingsGroup>
      </SettingsSubsection>
    );
  return <McpClientSettings setup={setup} />;
}

function McpClientSettings({ setup }: { readonly setup: McpClientSetupHost }) {
  const refreshDeviceSetup = useRefreshDeviceAgentSetup();
  // Looked for again on opening and on coming back to Crystal, so an app set up by hand in
  // Terminal meanwhile shows as added.
  const search = useAgentApps(setup, {
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
  const observed = useObservedAgentApps(setup);
  const [browseIds, setBrowseIds] =
    useState<ReadonlySet<McpSetupClient> | null>(null);
  const manualButton = useRef<HTMLButtonElement>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const [manual, setManual] = useState<{
    panel: ManualPanel | null;
    returnFocus: typeof manualButton;
  } | null>(null);
  const [pending, setPending] = useState<{
    client: McpSetupClient;
    action: 'add' | 'disconnect';
  } | null>(null);
  const [operationError, setOperationError] = useState<{
    client: McpSetupClient;
    detail: string;
  } | null>(null);

  const found = ordered(search.data?.clients ?? []);
  const { connections, available, unmanaged } = externalAgentConnections(
    found,
    observed.data ?? [],
  );
  const closeManual = () => setManual(null);
  const openManual = (panel: ManualPanel | null) => {
    setManual({ panel, returnFocus: browseIds ? browseButton : manualButton });
    setBrowseIds(null);
  };
  const changeConnection = async (
    client: McpSetupClient,
    action: 'add' | 'disconnect',
  ) => {
    setPending({ client, action });
    setOperationError(null);
    let disconnected: McpSetupClient | undefined;
    try {
      if (action === 'disconnect' && setup.disconnect) {
        await setup.disconnect(client);
        disconnected = client;
      } else if (action === 'add') {
        const results = await setup.apply({
          mode: 'automatic',
          clients: [client],
        });
        const status = results.find(
          (result) => result.client === client,
        )?.status;
        const detail = mcpSetupProblem(status ?? 'failed', 'add');
        if (detail) setOperationError({ client, detail });
      }
    } catch {
      setOperationError({
        client,
        detail:
          action === 'disconnect'
            ? `Couldn’t disconnect Crystal from ${CLIENTS[client].name}.`
            : 'Couldn’t add Crystal. Please try again.',
      });
    } finally {
      await refreshDeviceSetup(disconnected);
      setPending(null);
    }
  };

  const renderRow = (app: McpClientStatus) => {
    const { client, manual } = app;
    const instruction: ManualInstruction | undefined =
      isManualClient(client) && search.data
        ? manualInstruction(client, search.data.entry)
        : manual && { kind: 'file', ...manual };
    return (
      <AppRow
        key={app.client}
        app={app}
        issue={
          operationError?.client === app.client
            ? operationError.detail
            : undefined
        }
        pending={pending?.client === app.client ? pending.action : undefined}
        disabled={pending !== null}
        onAdd={() => void changeConnection(app.client, 'add')}
        onDisconnect={
          setup.disconnect &&
          (app.status === 'configured' || app.status === 'outdated')
            ? () => void changeConnection(app.client, 'disconnect')
            : undefined
        }
        onManual={
          instruction
            ? () => openManual({ name: CLIENTS[client].name, instruction })
            : undefined
        }
        onRefresh={() => {
          if (operationError?.client === app.client) setOperationError(null);
          void refreshDeviceSetup();
        }}
      />
    );
  };
  const inspectionNotice = search.isError ? (
    <InlineNotice
      appearance='surface'
      severity='error'
      action={{ label: 'Try again', onClick: () => refreshDeviceSetup() }}
    >
      Couldn’t look for agent apps on this Mac.
    </InlineNotice>
  ) : null;

  return (
    <SettingsSubsection title={TITLE}>
      {!browseIds ? inspectionNotice : null}
      <SettingsGroup>
        {!search.data && unmanaged.length === 0 ? (
          <p
            aria-live='polite'
            className='border-b border-[var(--dashboard-border-subtle)] py-4 text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'
          >
            {search.isError ? 'No apps to show.' : 'Looking for agent apps…'}
          </p>
        ) : (
          <div role='group' aria-label='Agent apps on this Mac'>
            {search.data &&
            connections.length === 0 &&
            available.length === 0 &&
            unmanaged.length === 0 ? (
              <p className='border-b border-[var(--dashboard-border-subtle)] py-4 text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
                No agent apps on this Mac yet. Install one, like Claude Code or
                Codex, or add Crystal to any app by hand.
              </p>
            ) : null}
            <div className={AGENT_LIST_SCROLL}>
              {connections
                .filter(({ client }) => !browseIds?.has(client))
                .map(renderRow)}
              {unmanaged.map(({ name, title, description }) => (
                <div key={name} className={ROW_CLASS}>
                  <AgentSettingsRow
                    mark={
                      <AppMark>
                        <ExternalLink />
                      </AppMark>
                    }
                    name={title ?? name}
                    description={description}
                  />
                </div>
              ))}
            </div>
            {search.data ? (
              <div className='flex flex-wrap items-center justify-between gap-x-3 py-1'>
                <AddAgentsButton
                  ref={browseButton}
                  label='Add external agents'
                  onClick={() =>
                    setBrowseIds(new Set(available.map(({ client }) => client)))
                  }
                />
                <button
                  type='button'
                  ref={manualButton}
                  aria-haspopup='dialog'
                  className={SURFACE_BUTTON_CLASS}
                  style={SURFACE_BUTTON_STYLE}
                  onClick={() => openManual(null)}
                >
                  Set up manually
                </button>
              </div>
            ) : null}
          </div>
        )}
      </SettingsGroup>
      {browseIds ? (
        <AgentCatalogDialog
          title='Add external agents'
          notice={inspectionNotice}
          agents={found
            .filter(({ client }) => browseIds.has(client))
            .map((app) => ({
              name: CLIENTS[app.client].name,
              description: CLIENTS[app.client].detail,
              row: renderRow(app),
            }))}
          footer={
            <AgentSettingsRow
              mark={<ClientMark client='other' />}
              name={MANUAL.other.name}
              description='Configure Crystal in your app'
              action={{
                label: 'Set up manually',
                onClick: () => {
                  if (search.data)
                    openManual({
                      name: MANUAL.other.name,
                      instruction: manualInstruction(
                        'other',
                        search.data.entry,
                      ),
                    });
                },
              }}
            />
          }
          onClose={() => setBrowseIds(null)}
          returnFocus={browseButton}
        />
      ) : null}
      {manual && search.data ? (
        <Dialog
          open
          closeOnOutsideClick
          surface='bare'
          ariaLabel='Set up manually'
          className='dashboard-surface agent-setup-dashboard w-[400px] max-w-[calc(100vw-32px)]'
          onClose={closeManual}
          returnFocus={manual.returnFocus}
        >
          {manual.panel === null ? (
            <ManualInstructions
              onClose={closeManual}
              entry={search.data.entry}
              initial={
                found
                  .filter(({ installed }) => installed)
                  .map(({ client }) => client)
                  .find(isManualClient) ?? 'claude-code'
              }
            />
          ) : (
            <div className='max-h-[calc(100dvh-32px)] overflow-y-auto rounded-[8px] bg-[var(--agent-setup-surface)] p-3 shadow-[var(--agent-setup-shadow)]'>
              <ManualInstructionPanel {...manual.panel} onClose={closeManual} />
            </div>
          )}
        </Dialog>
      ) : null}
    </SettingsSubsection>
  );
}

function AppRow({
  app,
  issue,
  pending,
  disabled,
  onAdd,
  onDisconnect,
  onManual,
  onRefresh,
}: {
  readonly app: McpClientStatus;
  readonly issue?: string;
  readonly pending?: 'add' | 'disconnect';
  readonly disabled: boolean;
  readonly onAdd: () => void;
  readonly onDisconnect?: () => void;
  readonly onManual?: () => void;
  readonly onRefresh: () => void;
}) {
  const presentation = CLIENTS[app.client];
  const { status } = app;
  const canAdd =
    app.installed && (status === 'absent' || status === 'outdated');
  const problem = issue ?? mcpSetupProblem(status);
  // Show apps known to share this client's settings.
  const via = alsoIn(app.via ?? []);
  const detail = via?.short ?? presentation.detail;
  const refresh = { label: 'Refresh status', onSelect: onRefresh };
  const statusMark =
    pending === 'disconnect'
      ? MCP_CONNECTION_STATUS.disconnecting
      : pending === 'add'
        ? MCP_CONNECTION_STATUS.adding
        : problem
          ? { ...MCP_CONNECTION_STATUS.setupNeeded, detail: problem }
          : status === 'configured'
            ? MCP_CONNECTION_STATUS.installed
            : undefined;
  return (
    <div className={ROW_CLASS}>
      <AgentSettingsRow
        mark={<ClientMark client={app.client} />}
        name={presentation.name}
        description={<span title={via?.full}>{detail}</span>}
        action={
          canAdd && !pending
            ? {
                label: app.status === 'outdated' ? 'Update' : 'Add',
                accessibleLabel: `${app.status === 'outdated' ? 'Update' : 'Add'} for ${presentation.name}`,
                disabled,
                onClick: onAdd,
              }
            : undefined
        }
        connection={{
          status: statusMark,
          menuActions: [
            ...(status === 'configured' || !onManual
              ? []
              : [{ label: 'Set up manually', onSelect: onManual }]),
            refresh,
            ...(onDisconnect
              ? [{ label: 'Disconnect', onSelect: onDisconnect }]
              : []),
          ],
          menuDisabled: disabled,
        }}
      />
    </div>
  );
}
