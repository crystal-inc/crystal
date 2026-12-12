import { ProviderConnector } from '@/features/ai-agent/connectors/ui/ProviderConnector';
import {
  acpConnectorDefinition,
  PROVIDER_CONNECTORS,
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
import { useState } from 'react';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { useReconnectAgent } from '@/features/ai-agent/connectors/core/hooks/useReconnectAgent';
import {
  isAcpAgentId,
  reconnectMethod,
  signsInOnlyInTerminal,
} from '@/features/ai-agent/domain/deviceAgents';
import { AgentMark } from '@/features/ai-agent/ui/AgentMark';
import {
  AgentSettingsRow,
  AgentTerminalLine,
} from './components/AgentSettingsRow';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';
import { ShowMoreButton } from './components/ShowMoreButton';

const TITLE = 'Integrated agents';

const READINESS_LABEL: Record<ProviderReadiness, string> = {
  ready: 'Ready',
  'signed-out': 'Signed out',
  'setup-needed': 'Setup needed',
  checking: 'Checking…',
  unavailable: 'Unavailable',
};

const SETUP_NEEDED_TONE =
  'bg-[var(--dashboard-warning-bg)] text-[var(--dashboard-warning)]';

/** The status pill's tone: `color.success.*`, `color.warning.*`, or the quiet well. */
const READINESS_TONE: Record<ProviderReadiness, string> = {
  ready: 'bg-[var(--dashboard-success-bg)] text-[var(--dashboard-success)]',
  'setup-needed': SETUP_NEEDED_TONE,
  'signed-out': SETUP_NEEDED_TONE,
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
    <ManagedAgentsSettings
      prepare={localAi.prepareProvider}
      connect={localAi.connectProvider}
      prepareAgent={localAi.prepareAgent}
      connectAgent={localAi.connectAgent}
    />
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
  const { reconnect, pendingAgentId } = useReconnectAgent();
  const [showAll, setShowAll] = useState(false);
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
  // Gate G3: Claude Code and Codex, then the Popular ACP agents; the rest behind one control.
  const acpEntries =
    prepareAgent && connectAgent
      ? entries.filter((entry) => isAcpAgentId(entry.id))
      : [];
  const popular = acpEntries.filter((entry) => entry.tier === 'popular');
  const others = acpEntries.filter((entry) => entry.tier !== 'popular');
  const visibleAcp = showAll ? [...popular, ...others] : popular;
  const rowProps = {
    unavailable,
    expanded,
    setOpen,
    reconnect,
    pendingAgentId,
  };
  return (
    <SettingsSubsection title={TITLE}>
      {unavailable ? (
        <ModelCatalogErrorToast onReload={() => void refetch()} />
      ) : null}
      <SettingsGroup>
        {PROVIDER_CONNECTORS.map((definition) => (
          <AgentRow
            key={definition.provider}
            {...rowProps}
            definition={definition}
            entry={entries.find((entry) => entry.id === definition.provider)}
            readiness={readinessOf(definition.provider)}
            prepare={prepare}
            connect={connect}
            onConnected={() => void refetch()}
            onPrepared={() => void refetch()}
          />
        ))}
        {prepareAgent && connectAgent
          ? visibleAcp.map((entry) => {
              const definition = acpConnectorDefinition(entry);
              return (
                <AgentRow
                  key={entry.id}
                  {...rowProps}
                  definition={definition}
                  entry={entry}
                  readiness={readinessOf(definition.provider)}
                  prepare={prepareAgent}
                  connectAgent={connectAgent}
                  onConnected={() => void catalog.refetch()}
                  onPrepared={() => void catalog.refetch()}
                />
              );
            })
          : null}
        {others.length > 0 ? (
          <ShowMoreButton
            expanded={showAll}
            count={others.length}
            noun='agent'
            onToggle={() => setShowAll((current) => !current)}
          />
        ) : null}
      </SettingsGroup>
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
  const open = expanded.has(provider);
  const terminalLogin = signsInOnlyInTerminal(entry);
  const terminalOnly = readiness === 'signed-out' && terminalLogin;
  const reconnectable = readiness === 'signed-out' && !terminalOnly;
  const pending = pendingAgentId === provider;
  const last = reconnectable ? reconnectMethod(provider, entry) : undefined;
  // The row opens with the method its last sign-in used. The key is typed, so one signed in with
  // a key opens on the key.
  const initialMethod = (
    last?.kind === 'needs-api-key'
      ? definition.methods.find((method) => method.takesApiKey)?.id
      : last?.kind === 'native'
        ? 'subscription'
        : last?.methodId
  ) as Method | undefined;
  return (
    <div className='border-b border-[var(--dashboard-border-subtle)] last:border-b-0'>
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
        summaryBusy={pending}
        onSummaryClick={
          reconnectable && !open
            ? (event) => {
                event.preventDefault();
                if (pending) return;
                void reconnect(provider).then((outcome) => {
                  if (
                    outcome === 'failed' ||
                    outcome === 'not-signed-in' ||
                    outcome === 'needs-api-key'
                  )
                    setOpen(provider, true);
                });
              }
            : undefined
        }
        onConnected={onConnected}
        onPrepared={onPrepared}
        className='[&>summary]:list-none [&>summary::-webkit-details-marker]:hidden [&>div]:mb-5 [&>div]:max-w-[380px]'
        summary={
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
            status={{
              label: READINESS_LABEL[readiness],
              className: READINESS_TONE[readiness],
            }}
            action={
              terminalOnly
                ? undefined
                : {
                    label: reconnectable
                      ? pending
                        ? 'Reconnecting…'
                        : 'Reconnect'
                      : readiness === 'ready'
                        ? 'Change connection'
                        : 'Connect',
                    disabled: unavailable || pending,
                  }
            }
          />
        }
      />
      {terminalOnly && entry?.loginCommand && !(acp && open) ? (
        <AgentTerminalLine command={entry.loginCommand} />
      ) : null}
    </div>
  );
}
