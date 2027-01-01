import {
  AGENT_LIST_MAX_HEIGHT,
  AGENT_LIST_SCROLL,
} from '@/features/agent-apps/agentListScroll';
import { CanvasScrollList } from '@/shared/pan-zoom/CanvasScrollList';
import {
  ProviderConnector,
  type ConnectorMode,
} from '@/features/ai-agent/connectors/ui/ProviderConnector';
import type { ProviderConnectorDefinition } from '@/features/ai-agent/connectors/catalog/definitions';
import type { DeviceAgentStatus } from '@/features/ai-agent/connectors/core/hooks/useDeviceAgentStatus';
import { useProviderPreparation } from '@/features/ai-agent/connectors/core/hooks/useProviderPreparation';
import type { AcpAgentId, ManagedProvider } from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import { getClientHost } from '@/platform/clientHostRegistry';
import { ModelCatalogErrorToast } from '@/features/ai-agent/ui/ModelCatalogErrorToast';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { Check } from '@repo/ui-kit/icons';
import { LoadingSpinner } from '@/shared/components/LoadingSpinner';
import { cn } from '@repo/ui-kit/utils/cn';
import { useRefreshAgentAvailability } from '@/features/agent/queries/useRefreshAgentAvailability';
import {
  isAcpAgentId,
  reconnectConnectorMethodId,
  signsInOnlyInTerminal,
} from '@/features/ai-agent/domain/deviceAgents';
import { AgentMark } from '@/features/ai-agent/ui/AgentMark';
import { AgentSettingsRow } from './AgentSettingsRow';
import { SettingsGroup } from './SettingsGroup';
import { AddAgentsButton } from './AddAgentsButton';
import {
  useIntegratedAgentCatalog,
  type AgentListRow,
} from '../core/hooks/useIntegratedAgentCatalog';
import { AgentCatalogDialog } from './AgentCatalogDialog';

type AgentListSurface = 'settings' | 'onboarding';

export function IntegratedAgentList({
  surface = 'settings',
  fallback = null,
}: {
  surface?: AgentListSurface;
  fallback?: ReactNode;
}) {
  const localAi = getClientHost().localAi;
  if (!localAi?.prepareProvider || !localAi.connectProvider) return fallback;
  return (
    <ManagedAgentList
      surface={surface}
      prepare={localAi.prepareProvider}
      connect={localAi.connectProvider}
      prepareAgent={localAi.prepareAgent}
      connectAgent={localAi.connectAgent}
    />
  );
}

function ManagedAgentList({
  surface,
  prepare,
  connect,
  prepareAgent,
  connectAgent,
}: {
  surface: AgentListSurface;
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
  connect: NonNullable<LocalAiHost['connectProvider']>;
  prepareAgent?: LocalAiHost['prepareAgent'];
  connectAgent?: LocalAiHost['connectAgent'];
}) {
  const {
    rows,
    ordered,
    unavailable,
    catalogError,
    catalogFetching,
    disabledAgents,
    setDisabled,
  } = useIntegratedAgentCatalog(
    surface === 'onboarding' ? 'installed' : 'known',
    !!(prepareAgent && connectAgent),
  );
  const refreshAvailability = useRefreshAgentAvailability();
  const refresh = () => void refreshAvailability();
  const [visibleIdsAtOpen, setVisibleIdsAtOpen] =
    useState<ReadonlySet<string> | null>(null);
  const browseTrigger = useRef<HTMLButtonElement>(null);
  const rowProps = { surface, refresh, refreshAvailability };
  // An installation refreshes the catalog. Keep the row in its dialog until the user finishes.
  const shown = visibleIdsAtOpen
    ? ordered.shown.filter((row) =>
        visibleIdsAtOpen.has(row.definition.provider),
      )
    : ordered.shown;
  const browsed = visibleIdsAtOpen
    ? rows.filter((row) => !visibleIdsAtOpen.has(row.definition.provider))
    : ordered.more;
  const renderRow = (row: AgentListRow) => {
    const agent = row.definition.provider;
    const disabled = disabledAgents.includes(agent);
    const toggleDisabled = () => setDisabled(agent, !disabled);
    if (!row.acp)
      return (
        <AgentRow
          key={row.definition.provider}
          {...rowProps}
          unavailable={unavailable}
          definition={row.definition}
          status={row.status}
          disabled={disabled}
          toggleDisabled={toggleDisabled}
          prepare={prepare}
          connect={connect}
        />
      );
    if (!prepareAgent || !connectAgent) return null;
    return (
      <AgentRow
        key={row.definition.provider}
        {...rowProps}
        unavailable={catalogError}
        definition={row.definition}
        status={row.status}
        disabled={disabled}
        toggleDisabled={toggleDisabled}
        prepare={prepareAgent}
        connectAgent={connectAgent}
        catalogFetching={catalogFetching}
      />
    );
  };
  return (
    <>
      {unavailable ? <ModelCatalogErrorToast onReload={refresh} /> : null}
      <SettingsGroup onCanvas={surface === 'onboarding'}>
        {shown.length === 0 ? null : surface === 'onboarding' ? (
          <>
            <CanvasScrollList
              className={cn(AGENT_LIST_MAX_HEIGHT, '-mx-2')}
              contentClassName='px-2'
            >
              {shown.map(renderRow)}
            </CanvasScrollList>
            <div
              aria-hidden='true'
              className='h-px shrink-0 bg-[var(--dashboard-border-subtle)]'
            />
          </>
        ) : (
          <div className='border-b border-[var(--dashboard-border-subtle)]'>
            <div className={cn(AGENT_LIST_SCROLL, '-mx-2 px-2')}>
              {shown.map(renderRow)}
            </div>
          </div>
        )}
        <AddAgentsButton
          ref={browseTrigger}
          onClick={() =>
            setVisibleIdsAtOpen(
              new Set(shown.map((row) => row.definition.provider)),
            )
          }
        />
      </SettingsGroup>
      {visibleIdsAtOpen ? (
        <AgentCatalogDialog
          className='w-[840px]'
          agents={browsed.map((row) => ({
            name: row.definition.name,
            description: row.definition.description,
            row: renderRow(row),
          }))}
          onClose={() => setVisibleIdsAtOpen(null)}
          returnFocus={browseTrigger}
        />
      ) : null}
    </>
  );
}

/** One agent's row, with the shared connection control and provider-specific connector. */
function AgentRow<
  Provider extends ManagedProvider | AcpAgentId,
  Method extends string,
>({
  definition,
  status,
  disabled,
  toggleDisabled,
  surface,
  unavailable,
  refresh,
  refreshAvailability,
  prepare,
  connect,
  connectAgent,
  catalogFetching,
}: {
  definition: ProviderConnectorDefinition<Provider, Method>;
  status: DeviceAgentStatus;
  disabled: boolean;
  toggleDisabled(): void;
  surface: AgentListSurface;
  unavailable: boolean;
  refresh(): void;
  refreshAvailability(waitFor: 'all' | 'catalog'): Promise<void>;
  prepare: (
    provider: Provider,
    onProgress: Parameters<NonNullable<LocalAiHost['prepareProvider']>>[1],
  ) => Promise<void>;
  connect?: LocalAiHost['connectProvider'];
  connectAgent?: LocalAiHost['connectAgent'];
  catalogFetching?: boolean;
}) {
  const { provider, name, description } = definition;
  const { entry, installed, unavailableMessage } = status;
  // A background probe can briefly return 'checking' even for a connected agent.
  // Keep the last confirmed row controls until that probe has a result.
  const [confirmed, setConfirmed] = useState(status.readiness);
  if (status.readiness !== 'checking' && confirmed !== status.readiness)
    setConfirmed(status.readiness);
  const readiness =
    status.readiness === 'checking' ? confirmed : status.readiness;
  const [refreshing, startRefresh] = useTransition();
  const [dialog, setDialog] = useState<ConnectorMode | null>(null);
  // A refresh can confirm sign-in without a form submission (e.g. existing credentials).
  // An explicit change of an already working connection must still be allowed.
  if (dialog && dialog !== 'change' && status.readiness === 'ready')
    setDialog(null);
  const preparation = useProviderPreparation(prepare, provider, name, refresh);
  const acp = isAcpAgentId(provider);
  const onboarding = surface === 'onboarding';
  const needsInstall =
    !installed &&
    !disabled &&
    (acp || (onboarding && readiness === 'setup-needed'));
  const terminalLogin = signsInOnlyInTerminal(entry);
  const needsSetup =
    !disabled && readiness !== 'ready' && readiness !== 'checking';
  const setupLabel = onboarding ? 'Connect' : 'Set up';
  const lastMethodId =
    readiness === 'signed-out' && !terminalLogin
      ? reconnectConnectorMethodId(provider, entry, definition.methods)
      : undefined;
  const initialMethod = definition.methods.find(
    (method) => method.id === lastMethodId,
  )?.id;
  const canChangeConnection =
    !unavailable && (terminalLogin || definition.methods.length > 0);
  const refreshAgent = () => refreshAvailability(acp ? 'catalog' : 'all');
  const openSetup = () => {
    setDialog(needsInstall ? 'install' : 'setup');
    void preparation.start();
  };
  function controls() {
    if (onboarding && disabled)
      return {
        action: {
          label: 'Enable',
          accessibleLabel: `Enable ${name}`,
          onClick: toggleDisabled,
        },
      };
    if (needsInstall || needsSetup)
      return {
        action: {
          label: needsInstall ? 'Install' : setupLabel,
          accessibleLabel: needsInstall ? undefined : `${setupLabel} ${name}`,
          disabled: unavailable,
          opensDialog: true,
          onClick: openSetup,
        },
      };
    if (onboarding)
      return {
        connection: {
          status:
            readiness === 'ready'
              ? { label: 'Connected', icon: Check, showLabel: true }
              : undefined,
          menuActions: [],
        },
      };
    return {
      connection: {
        status: refreshing
          ? { label: 'Checking…', icon: LoadingSpinner }
          : disabled
            ? 'Disabled'
            : undefined,
        menuDisabled: refreshing,
        toggle:
          disabled || readiness === 'ready'
            ? {
                checked: !disabled,
                disabled: refreshing,
                onChange: toggleDisabled,
              }
            : undefined,
        menuActions: [
          ...(canChangeConnection
            ? [
                {
                  label: 'Change connection',
                  onSelect: () => setDialog('change'),
                },
              ]
            : []),
          {
            label: 'Refresh status',
            onSelect: () => startRefresh(refreshAgent),
          },
        ],
      },
    };
  }
  return (
    <div
      data-agent-row={provider}
      className='border-b border-[var(--dashboard-border-subtle)] last:border-b-0'
    >
      <AgentSettingsRow
        mark={
          <AgentMark
            agentId={provider}
            displayName={name}
            iconUrl={entry?.iconUrl}
          />
        }
        name={name}
        description={description}
        {...controls()}
      />
      <ProviderConnector
        key={dialog === 'install' || dialog === 'setup' ? 'setup' : 'manage'}
        preparation={preparation}
        connect={connect}
        connectAgent={connectAgent}
        definition={definition}
        mode={dialog}
        onClose={() => setDialog(null)}
        initialMethod={initialMethod}
        installing={acp && needsInstall}
        checkingCatalog={
          acp &&
          (status.readiness === 'checking' ||
            (!status.signInKnown && !!catalogFetching))
        }
        terminalCommand={terminalLogin ? entry?.loginCommand : undefined}
        unavailableMessage={unavailableMessage}
        onConnected={refreshAgent}
      />
    </div>
  );
}
