import { ProviderConnector } from '@/features/ai-agent/connectors/ui/ProviderConnector';
import { PROVIDER_CONNECTORS } from '@/features/ai-agent/connectors/catalog/definitions';
import {
  useProviderReadiness,
  type ProviderReadiness,
} from '@/features/ai-agent/connectors/core/hooks/useProviderReadiness';
import { getClientHost, type LocalAiHost } from '@/platform';
import { ModelCatalogErrorToast } from '@/features/ai-agent/ui/ModelCatalogErrorToast';
import { useState } from 'react';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { useReconnectAgent } from '@/features/ai-agent/connectors/core/hooks/useReconnectAgent';
import {
  reconnectMethod,
  signsInOnlyInTerminal,
} from '@/features/ai-agent/domain/deviceAgents';
import { AgentMark } from '@/features/ai-agent/ui/AgentMark';
import {
  AgentSettingsRow,
  AgentTerminalLine,
} from './components/AgentSettingsRow';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';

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
    />
  );
}

function ManagedAgentsSettings({
  prepare,
  connect,
}: {
  prepare: NonNullable<LocalAiHost['prepareProvider']>;
  connect: NonNullable<LocalAiHost['connectProvider']>;
}) {
  const { unavailable, readinessOf, refetch } = useProviderReadiness();
  const catalog = useAgentCatalog();
  const { reconnect, pendingAgentId } = useReconnectAgent();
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
  return (
    <SettingsSubsection title={TITLE}>
      {unavailable ? (
        <ModelCatalogErrorToast onReload={() => void refetch()} />
      ) : null}
      <SettingsGroup>
        {PROVIDER_CONNECTORS.map((definition) => {
          const { provider, name, company } = definition;
          const entry = catalog.data?.agents.find(
            (agent) => agent.id === provider,
          );
          const readiness = readinessOf(provider);
          const terminalOnly =
            readiness === 'signed-out' && signsInOnlyInTerminal(entry);
          const reconnectable = readiness === 'signed-out' && !terminalOnly;
          const pending = pendingAgentId === provider;
          return (
            <div
              key={provider}
              className='border-b border-[var(--dashboard-border-subtle)] last:border-b-0'
            >
              <ProviderConnector
                prepare={prepare}
                connect={connect}
                definition={definition}
                disabled={unavailable}
                open={expanded.has(provider)}
                onOpenChange={(open) => setOpen(provider, open)}
                initialMethod={
                  reconnectable
                    ? reconnectMethod(provider, entry).kind === 'needs-api-key'
                      ? 'api'
                      : 'subscription'
                    : undefined
                }
                summaryBusy={pending}
                onSummaryClick={
                  reconnectable && !expanded.has(provider)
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
                onConnected={() => void refetch()}
                onPrepared={() => void refetch()}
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
              {terminalOnly && entry?.loginCommand ? (
                <AgentTerminalLine command={entry.loginCommand} />
              ) : null}
            </div>
          );
        })}
      </SettingsGroup>
    </SettingsSubsection>
  );
}
