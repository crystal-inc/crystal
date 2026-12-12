import { ProviderConnector } from '@/features/ai-agent/connectors/ui/ProviderConnector';
import { PROVIDER_CONNECTORS } from '@/features/ai-agent/connectors/catalog/definitions';
import {
  useProviderReadiness,
  type ProviderReadiness,
} from '@/features/ai-agent/connectors/core/hooks/useProviderReadiness';
import { getClientHost, type LocalAiHost } from '@/platform';
import { ModelCatalogErrorToast } from '@/features/ai-agent/ui/ModelCatalogErrorToast';
import { useState } from 'react';
import type { AgentCatalogEntry } from '@repo/api-contracts';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { useReconnectAgent } from '@/features/ai-agent/connectors/core/hooks/useReconnectAgent';
import { signsInOnlyInTerminal } from '@/features/ai-agent/domain/deviceAgents';
import { AgentMark } from '@/features/ai-agent/ui/AgentMark';
import { AgentSettingsRow } from './components/AgentSettingsRow';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';

const TITLE = 'Integrated agents';

const READINESS_LABEL: Record<ProviderReadiness, string> = {
  ready: 'Ready',
  'signed-out': 'Signed out',
  'setup-needed': 'Setup needed',
  checking: 'Checking…',
  unavailable: 'Unavailable',
};

/** The status pill's tone: `color.success.*`, `color.warning.*`, or the quiet well. */
const READINESS_TONE: Record<ProviderReadiness, string> = {
  ready: 'bg-[var(--dashboard-success-bg)] text-[var(--dashboard-success)]',
  'setup-needed':
    'bg-[var(--dashboard-warning-bg)] text-[var(--dashboard-warning)]',
  'signed-out':
    'bg-[var(--dashboard-warning-bg)] text-[var(--dashboard-warning)]',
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
  // D3 (owner-open): Reconnect repeats the last sign-in in one click; when it does not connect,
  // the row expands with the connection methods and the last-used one chosen. The only place.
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
          const lastMethod = lastConnectionMethod(entry);
          const terminalOnly =
            readiness === 'signed-out' && signsInOnlyInTerminal(entry);
          const reconnectable = readiness === 'signed-out' && !terminalOnly;
          return (
            <ProviderConnector
              key={provider}
              prepare={prepare}
              connect={connect}
              definition={definition}
              disabled={unavailable}
              open={expanded.has(provider)}
              onOpenChange={(open) => setOpen(provider, open)}
              initialMethod={reconnectable ? lastMethod : undefined}
              onConnected={() => void refetch()}
              onPrepared={() => void refetch()}
              className='border-b border-[var(--dashboard-border-subtle)] last:border-b-0 [&>summary]:list-none [&>summary::-webkit-details-marker]:hidden [&>div]:mb-5 [&>div]:max-w-[380px]'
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
                      : reconnectable
                        ? {
                            label: 'Reconnect',
                            disabled: pendingAgentId === provider,
                            onClick: () =>
                              void reconnect(provider).then((outcome) => {
                                if (outcome !== 'connected')
                                  setOpen(provider, true);
                              }),
                          }
                        : {
                            label:
                              readiness === 'ready'
                                ? 'Change connection'
                                : 'Connect',
                            disabled: unavailable,
                          }
                  }
                  terminalCommand={
                    terminalOnly ? entry?.loginCommand : undefined
                  }
                />
              }
            />
          );
        })}
      </SettingsGroup>
    </SettingsSubsection>
  );
}

/** The connection method the row opens with: Direct API for an agent last signed in with a key. */
function lastConnectionMethod(
  entry: AgentCatalogEntry | undefined,
): 'api' | 'subscription' {
  return entry?.lastSignInMethod === 'api' ? 'api' : 'subscription';
}
