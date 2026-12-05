import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type {
  McpClientConfiguration,
  McpClientStatus,
  McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import { Check } from '@repo/ui-kit/icons';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  agentAppsQuery,
  alsoIn,
  ClientMark,
  CLIENTS,
  isManualClient,
  POPULAR_CLIENTS,
} from '@/features/agent-apps/agentApps';
import { ManualInstructions } from '@/features/agent-apps/ManualInstructionsPanel';
import { getClientHost, type McpClientSetupHost } from '@/platform';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import { AppMark } from './components/AppMark';
import { SettingsGroup, SettingsSection } from './components/SettingsGroup';

const TITLE = 'MCP';
const DESCRIPTION = 'Let your other apps control Crystal over MCP.';

/** How many apps stand in for the popular ones on a Mac that has none of them. */
const LEADING_ROWS = 5;

const PRIMARY_BUTTON_CLASS =
  'flex h-8 shrink-0 items-center rounded-[8px] bg-[var(--dashboard-inverse)] px-3 text-[13px] font-medium leading-5 text-[var(--dashboard-on-inverse)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-40';

/** An app Crystal can add itself to now: found, and holding no entry of Crystal's yet. */
const addable = (status: McpClientStatus) =>
  status.installed &&
  (status.status === 'absent' || status.status === 'outdated');

/** The found apps, the popular ones first in their own order, the rest in the catalogue's. */
function ordered(found: readonly McpClientStatus[]) {
  const rank = (client: McpSetupClient) => {
    const index = POPULAR_CLIENTS.indexOf(client);
    return index === -1 ? POPULAR_CLIENTS.length : index;
  };
  return [...found].sort((a, b) => rank(a.client) - rank(b.client));
}

/**
 * Crystal in the user's agent apps, any time after onboarding: the apps found on this Mac, the
 * popular ones first and the rest behind one click, added on one button or set up by hand.
 */
export function McpSettings() {
  const setup = getClientHost().mcp?.clientSetup;
  if (!setup)
    return (
      <SettingsSection title={TITLE} description={DESCRIPTION}>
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
      </SettingsSection>
    );
  return <McpClientSettings setup={setup} />;
}

function McpClientSettings({ setup }: { readonly setup: McpClientSetupHost }) {
  const queryClient = useQueryClient();
  // Looked for again on opening and on coming back to Crystal, so an app set up by hand in
  // Terminal meanwhile shows as added.
  const search = useQuery({
    ...agentAppsQuery(setup),
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
  const [showAll, setShowAll] = useState(false);
  const [manual, setManual] = useState(false);
  const [unticked, setUnticked] = useState<ReadonlySet<McpSetupClient>>(
    () => new Set(),
  );
  const [adding, setAdding] = useState(false);
  const [results, setResults] = useState<readonly McpClientConfiguration[]>(
    [],
  );
  const [error, setError] = useState<string | null>(null);

  const found = ordered(
    (search.data?.clients ?? []).filter((client) => client.installed),
  );
  const popular = found.filter((client) =>
    POPULAR_CLIENTS.includes(client.client),
  );
  const leading = popular.length > 0 ? popular : found.slice(0, LEADING_ROWS);
  const rest = found.slice(leading.length);
  const visible = showAll ? found : leading;
  const ticked = found.filter(
    (client) => addable(client) && !unticked.has(client.client),
  );

  const add = async () => {
    setAdding(true);
    setError(null);
    try {
      const answered = await setup.apply({
        mode: 'automatic',
        clients: ticked.map((client) => client.client),
      });
      setResults(answered);
      await queryClient.invalidateQueries({ queryKey: ['device-agent-setup'] });
    } catch {
      setError('Couldn’t add Crystal. Please try again.');
    } finally {
      setAdding(false);
    }
  };

  return (
    <SettingsSection title={TITLE} description={DESCRIPTION}>
      {search.isError && !search.data ? (
        <InlineNotice
          appearance='surface'
          severity='error'
          action={{ label: 'Try again', onClick: () => search.refetch() }}
        >
          Couldn’t look for agent apps on this Mac.
        </InlineNotice>
      ) : null}
      <SettingsGroup>
        {!search.data ? (
          <p
            aria-live='polite'
            className='border-b border-[var(--dashboard-border-subtle)] py-4 text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'
          >
            {search.isError ? 'No apps to show.' : 'Looking for agent apps…'}
          </p>
        ) : found.length === 0 ? (
          <p className='border-b border-[var(--dashboard-border-subtle)] py-4 text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
            No agent apps on this Mac yet. Install one, like Claude Code or
            Codex, or add Crystal to any app by hand.
          </p>
        ) : (
          <div role='group' aria-label='Agent apps on this Mac'>
            {visible.map((status) => (
              <AppRow
                key={status.client}
                status={status}
                ticked={ticked.some((client) => client.client === status.client)}
                result={results.find((result) => result.client === status.client)}
                disabled={adding}
                onToggle={() =>
                  setUnticked((current) => {
                    const next = new Set(current);
                    if (!next.delete(status.client)) next.add(status.client);
                    return next;
                  })
                }
              />
            ))}
            {rest.length > 0 ? (
              <button
                type='button'
                aria-expanded={showAll}
                onClick={() => setShowAll((current) => !current)}
                className='flex h-11 w-full items-center border-b border-[var(--dashboard-border-subtle)] text-left text-[12px] font-medium leading-4 text-[var(--dashboard-text-secondary)] hover:text-[var(--dashboard-text)] focus-visible:outline-none focus-visible:underline'
              >
                {showAll
                  ? 'Show fewer apps'
                  : `Show ${rest.length} more ${rest.length === 1 ? 'app' : 'apps'}`}
              </button>
            ) : null}
          </div>
        )}
        <div className='flex flex-wrap items-center gap-3 py-4'>
          <button
            type='button'
            className={PRIMARY_BUTTON_CLASS}
            disabled={!search.data || ticked.length === 0 || adding}
            onClick={add}
          >
            {adding
              ? 'Adding…'
              : ticked.length > 0
                ? `Add to ${ticked.length} ${ticked.length === 1 ? 'app' : 'apps'}`
                : 'Add automatically'}
          </button>
          <button
            type='button'
            aria-expanded={manual}
            disabled={!search.data}
            className={SURFACE_BUTTON_CLASS}
            style={SURFACE_BUTTON_STYLE}
            onClick={() => setManual((current) => !current)}
          >
            {manual ? 'Hide instructions' : 'Set up manually'}
          </button>
          {error ? (
            <p
              role='alert'
              className='text-[12px] leading-4 text-[var(--dashboard-danger)]'
            >
              {error}
            </p>
          ) : null}
        </div>
        {manual && search.data ? (
          <div className='agent-setup-dashboard pb-5'>
            <ManualInstructions
              entry={search.data.entry}
              initial={
                found.map((status) => status.client).find(isManualClient) ??
                'claude-code'
              }
            />
          </div>
        ) : null}
      </SettingsGroup>
    </SettingsSection>
  );
}

/** What a row says on its right: the answer to the last add, Crystal already there, or a tick. */
function AppRow({
  status,
  ticked,
  result,
  disabled,
  onToggle,
}: {
  readonly status: McpClientStatus;
  readonly ticked: boolean;
  readonly result?: McpClientConfiguration;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const presentation = CLIENTS[status.client];
  const added = result?.status === 'configured' || status.status === 'configured';
  const failed = result !== undefined && result.status !== 'configured';
  const blocked =
    status.status === 'conflict'
      ? 'Has another “crystal” server'
      : status.status === 'failed'
        ? 'Couldn’t read its settings'
        : null;
  // Apps that run on this one's settings (Conductor, T3 Code) get Crystal with it.
  const via = alsoIn(status.via ?? []);
  const detail = blocked ?? via?.short ?? presentation.detail;
  const canTick = addable(status) && !added;
  return (
    <div className='flex h-14 items-center gap-3 border-b border-[var(--dashboard-border-subtle)]'>
      <AppMark>
        <ClientMark client={status.client} />
      </AppMark>
      <div className='flex min-w-0 flex-1 flex-col'>
        <span className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
          {presentation.name}
        </span>
        <span
          title={blocked ? undefined : via?.full}
          className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'
        >
          {detail}
        </span>
      </div>
      {added ? (
        <span className='flex h-[22px] items-center gap-1 rounded-full bg-[var(--dashboard-success-bg)] px-2 text-[11px] font-medium leading-4 text-[var(--dashboard-success)]'>
          <Check aria-hidden='true' className='size-3' />
          Added
        </span>
      ) : failed ? (
        <span className='text-[12px] leading-4 font-medium text-[var(--dashboard-danger)]'>
          {result.status === 'conflict' ? 'Name taken' : 'Not added'}
        </span>
      ) : canTick ? (
        <button
          type='button'
          role='checkbox'
          aria-checked={ticked}
          aria-label={`Add to ${presentation.name}`}
          disabled={disabled}
          onClick={onToggle}
          className={cn(
            'flex size-[18px] shrink-0 items-center justify-center rounded-[5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
            ticked
              ? 'bg-[var(--dashboard-inverse)] text-[var(--dashboard-on-inverse)]'
              : 'shadow-[inset_0_0_0_1.5px_var(--dashboard-border-strong,rgb(0_0_0/0.2))]',
          )}
        >
          {ticked ? <Check aria-hidden='true' className='size-3' strokeWidth={2.5} /> : null}
        </button>
      ) : null}
    </div>
  );
}
