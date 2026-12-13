import { ProviderConnector } from '@/features/ai-agent/connectors/ui/ProviderConnector';
import {
  acpConnectorDefinition,
  PROVIDER_CONNECTORS,
  type AcpConnectorDefinition,
  type ProviderConnectorDefinition,
} from '@/features/ai-agent/connectors/catalog/definitions';
import {
  useProviderReadiness,
  type ProviderReadiness,
} from '@/features/ai-agent/connectors/core/hooks/useProviderReadiness';
import type {
  AcpAgentId,
  AgentCatalogEntry,
  ManagedProvider,
} from '@repo/api-contracts';
import { getClientHost, type LocalAiHost } from '@/platform';
import { ModelCatalogErrorToast } from '@/features/ai-agent/ui/ModelCatalogErrorToast';
import { useRef, useState } from 'react';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { useReconnectAgent } from '@/features/ai-agent/connectors/core/hooks/useReconnectAgent';
import {
  isAcpAgentId,
  isAcpCatalogEntry,
  reconnectConnectorMethodId,
  signsInOnlyInTerminal,
} from '@/features/ai-agent/domain/deviceAgents';
import { AgentMark } from '@/features/ai-agent/ui/AgentMark';
import {
  AgentSettingsRow,
  AgentTerminalLine,
} from './components/AgentSettingsRow';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';
import {
  SUCCESS_STATUS_TONE,
  WARNING_STATUS_TONE,
} from './components/StatusPill';
import { UserMcpServersSettings } from './UserMcpServersSettings';
import { ShowMoreButton } from './components/ShowMoreButton';
import { orderAgentList } from './agentListOrder';
import { AgentCatalogDialog } from './components/AgentCatalogDialog';
import { AgentConnectionButton } from './components/AgentConnectionButton';

const TITLE = 'Integrated agents';

const READINESS_LABEL: Record<ProviderReadiness, string> = {
  ready: 'Ready',
  'signed-out': 'Signed out',
  'setup-needed': 'Setup needed',
  checking: 'Checking…',
  unavailable: 'Unavailable',
};

/** A row in one of these states is one of the user's own agents: it leads the list. */
const OWN_READINESS: ReadonlySet<ProviderReadiness> = new Set([
  'ready',
  'signed-out',
]);

type AgentListRow =
  | {
      acp: false;
      definition: ProviderConnectorDefinition;
      entry: AgentCatalogEntry | undefined;
    }
  | { acp: true; definition: AcpConnectorDefinition; entry: AgentCatalogEntry };

/** The status pill's tone: `color.success.*`, `color.warning.*`, or the quiet well. */
const READINESS_TONE: Record<ProviderReadiness, string> = {
  ready: SUCCESS_STATUS_TONE,
  'setup-needed': WARNING_STATUS_TONE,
  'signed-out': WARNING_STATUS_TONE,
  checking: 'bg-[var(--dashboard-well)] text-[var(--dashboard-text-tertiary)]',
  unavailable:
    'bg-[var(--dashboard-well)] text-[var(--dashboard-text-tertiary)]',
};

export function AgentsSettings() {
  const localAi = getClientHost().localAi;
  if (!localAi?.prepareProvider || !localAi.connectProvider) {
    return (
      <SettingsSubsection title={TITLE}>
        <SettingsGroup>
          <div className='flex flex-col gap-0.5 py-4'>
            <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
              Agents are available on desktop
            </h2>
            <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              Use Codex and Claude Code in Crystal for macOS with your
              subscription or API account.
            </p>
          </div>
        </SettingsGroup>
      </SettingsSubsection>
    );
  }
  return (
    <>
      <ManagedAgentsSettings
        prepare={localAi.prepareProvider}
        connect={localAi.connectProvider}
        prepareAgent={localAi.prepareAgent}
        connectAgent={localAi.connectAgent}
      />
      {localAi.userMcpServers ? <UserMcpServersSettings /> : null}
    </>
  );
}

function ManagedAgentsSettings({
  prepare,
  connect,
  prepareAgent,
  connectAgent,
}: {
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
  connect: NonNullable<LocalAiHost['connectProvider']>;
  prepareAgent?: LocalAiHost['prepareAgent'];
  connectAgent?: LocalAiHost['connectAgent'];
}) {
  const { unavailable, readinessOf, refetch } = useProviderReadiness();
  const catalog = useAgentCatalog();
  const { reconnect, cancel, refresh, pendingAgentId } = useReconnectAgent();
  const [previewIds, setPreviewIds] = useState<ReadonlySet<string> | null>(
    null,
  );
  const browseTrigger = useRef<HTMLButtonElement>(null);
  // D3 (owner-open): Reconnect repeats the last sign-in in one click; when it fails, the row
  // expands with the connection methods and the last-used one chosen. The only place. A
  // cancelled attempt (another row's Reconnect, leaving the page) leaves the row as it was.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const setOpen = (agentId: string, open: boolean) =>
    setExpanded((current) => {
      if (current.has(agentId) === open) return current;
      const next = new Set(current);
      if (open) next.add(agentId);
      else next.delete(agentId);
      return next;
    });
  const entries = catalog.data?.agents ?? [];
  const acpEntries =
    prepareAgent && connectAgent ? entries.filter(isAcpCatalogEntry) : [];
  const rowProps = {
    unavailable,
    expanded,
    setOpen,
    reconnect,
    pendingAgentId,
    refresh,
  };
  // Standing order: Claude Code and Codex, the Popular ACP agents, the rest (gate G3); then the
  // user's own agents first and at most AGENT_LIST_LIMIT rows before Show more (decision D).
  const rows: readonly AgentListRow[] = [
    ...PROVIDER_CONNECTORS.map((definition) => ({
      definition,
      entry: entries.find((entry) => entry.id === definition.provider),
      acp: false as const,
    })),
    ...[
      ...acpEntries.filter((entry) => entry.tier === 'popular'),
      ...acpEntries.filter((entry) => entry.tier !== 'popular'),
    ].map((entry) => ({
      definition: acpConnectorDefinition(entry),
      entry,
      acp: true as const,
    })),
  ];
  const ordered = orderAgentList(rows, {
    isOwn: (row) =>
      (row.acp && !!row.entry.installed) ||
      OWN_READINESS.has(readinessOf(row.definition.provider)),
    fillsList: (row) => !row.acp || row.entry.tier === 'popular',
  });
  // An installation refreshes the catalog. Keep the row in its dialog until the user finishes.
  const orderedRows = [...ordered.shown, ...ordered.more];
  const shown = previewIds
    ? orderedRows.filter((row) => previewIds.has(row.definition.provider))
    : ordered.shown;
  const more = previewIds
    ? orderedRows.filter((row) => !previewIds.has(row.definition.provider))
    : ordered.more;
  const renderRow = (row: AgentListRow) => {
    const readiness = readinessOf(row.definition.provider);
    if (!row.acp)
      return (
        <AgentRow
          key={row.definition.provider}
          {...rowProps}
          definition={row.definition}
          entry={row.entry}
          readiness={readiness}
          prepare={prepare}
          connect={connect}
          onConnected={() => void refetch()}
          onPrepared={() => void refetch()}
        />
      );
    if (!prepareAgent || !connectAgent) return null;
    return (
      <AgentRow
        key={row.definition.provider}
        {...rowProps}
        definition={row.definition}
        entry={row.entry}
        readiness={readiness}
        prepare={prepareAgent}
        connectAgent={connectAgent}
        onConnected={refresh}
        onPrepared={refresh}
      />
    );
  };
  return (
    <SettingsSubsection title={TITLE}>
      {unavailable ? (
        <ModelCatalogErrorToast onReload={() => void refetch()} />
      ) : null}
      <SettingsGroup>
        {shown.map(renderRow)}
        {more.length > 0 ? (
          <ShowMoreButton
            ref={browseTrigger}
            count={more.length}
            noun='agent'
            opensDialog
            trailingRule={false}
            onToggle={() =>
              setPreviewIds(
                new Set(shown.map((row) => row.definition.provider)),
              )
            }
          />
        ) : null}
      </SettingsGroup>
      {previewIds ? (
        <AgentCatalogDialog
          agents={more.map((row) => ({
            name: row.definition.name,
            description: row.definition.company,
            row: renderRow(row),
          }))}
          onClose={() => {
            if (pendingAgentId && !previewIds.has(pendingAgentId)) cancel();
            setExpanded(
              (current) =>
                new Set([...current].filter((id) => previewIds.has(id))),
            );
            setPreviewIds(null);
          }}
          returnFocus={browseTrigger}
        />
      ) : null}
    </SettingsSubsection>
  );
}

/** One agent's row: native provider or ACP agent, the same pill, button and expanded connector. */
function AgentRow<
  Provider extends ManagedProvider | AcpAgentId,
  Method extends string,
>({
  definition,
  entry,
  readiness,
  unavailable,
  expanded,
  setOpen,
  reconnect,
  pendingAgentId,
  refresh,
  prepare,
  connect,
  connectAgent,
  onConnected,
  onPrepared,
}: {
  definition: ProviderConnectorDefinition<Provider, Method>;
  entry: AgentCatalogEntry | undefined;
  readiness: ProviderReadiness;
  unavailable: boolean;
  expanded: ReadonlySet<string>;
  setOpen(agentId: string, open: boolean): void;
  reconnect: ReturnType<typeof useReconnectAgent>['reconnect'];
  pendingAgentId: string | null;
  refresh(): void;
  prepare: (
    provider: Provider,
    onProgress: Parameters<NonNullable<LocalAiHost['prepareProvider']>>[1],
  ) => Promise<void>;
  connect?: LocalAiHost['connectProvider'];
  connectAgent?: LocalAiHost['connectAgent'];
  onConnected(): void;
  onPrepared(): void;
}) {
  const { provider, name, company } = definition;
  const acp = isAcpAgentId(provider);
  const needsInstall = acp && !entry?.installed;
  const open = expanded.has(provider);
  const terminalLogin = signsInOnlyInTerminal(entry);
  const terminalOnly = readiness === 'signed-out' && terminalLogin;
  const reconnectable = readiness === 'signed-out' && !terminalOnly;
  const pending = pendingAgentId === provider;
  // The row opens on the method its last sign-in used.
  const lastMethodId = reconnectable
    ? reconnectConnectorMethodId(provider, entry, definition.methods)
    : undefined;
  const initialMethod = definition.methods.find(
    (method) => method.id === lastMethodId,
  )?.id;
  const status =
    needsInstall && readiness === 'setup-needed'
      ? undefined
      : {
          label: pending ? 'Reconnecting…' : READINESS_LABEL[readiness],
          className: READINESS_TONE[readiness],
        };
  const toggleConnection = () => setOpen(provider, !open);
  const activateConnection = () => {
    if (!reconnectable || open) {
      toggleConnection();
      return;
    }
    void reconnect(provider).then((outcome) => {
      if (
        outcome === 'failed' ||
        outcome === 'not-signed-in' ||
        outcome === 'needs-api-key'
      )
        setOpen(provider, true);
    });
  };
  const connectionAction = open
    ? 'Hide connection options'
    : reconnectable
      ? 'Reconnect'
      : readiness === 'ready'
        ? 'Change connection'
        : 'Connect';
  const renderRow = (
    props: Pick<
      Parameters<typeof AgentSettingsRow>[0],
      'action' | 'connectionControl'
    >,
  ) => (
    <AgentSettingsRow
      mark={
        <AgentMark
          agentId={provider}
          displayName={name}
          iconUrl={entry?.iconUrl}
          size='row'
        />
      }
      name={name}
      company={company}
      status={status}
      {...props}
    />
  );
  return (
    <div
      data-agent-row={provider}
      className='border-b border-[var(--dashboard-border-subtle)] last:border-b-0'
    >
      <ProviderConnector
        prepare={prepare}
        connect={connect}
        connectAgent={connectAgent}
        definition={definition}
        disabled={unavailable}
        open={open}
        onOpenChange={(next) => setOpen(provider, next)}
        initialMethod={initialMethod}
        // Both lines are the expanded row's: a collapsed row's terminal line sits below it.
        terminalCommand={
          acp && open && terminalLogin ? entry?.loginCommand : undefined
        }
        unavailableMessage={
          acp && open && entry?.signIn === 'failed'
            ? entry.unavailableMessage
            : undefined
        }
        onConnected={onConnected}
        onPrepared={onPrepared}
        className='[&>summary]:list-none [&>summary::-webkit-details-marker]:hidden [&>div]:mb-5 [&>div]:max-w-[380px]'
        installHeader={
          needsInstall
            ? (action) => renderRow({ action: { ...action, label: 'Install' } })
            : undefined
        }
        header={
          needsInstall
            ? undefined
            : renderRow({
                connectionControl:
                  !terminalOnly && status ? (
                    <AgentConnectionButton
                      agentName={name}
                      statusLabel={status.label}
                      action={connectionAction}
                      disabled={unavailable || pending}
                      open={open}
                      onAction={activateConnection}
                      onConnectionOptions={toggleConnection}
                      onRefresh={refresh}
                    />
                  ) : null,
              })
        }
      />
      {terminalOnly && entry?.loginCommand && !(acp && open) ? (
        <AgentTerminalLine command={entry.loginCommand} />
      ) : null}
    </div>
  );
}
