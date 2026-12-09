import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  MCP_SETUP_CLIENTS,
  type McpClientConfiguration,
  type McpClientStatus,
  type McpSetupClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import { AlertTriangle, Check } from '@repo/ui-kit/icons';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  alsoIn,
  ClientMark,
  CLIENTS,
  isManualClient,
} from '@/features/agent-apps/agentApps';
import { ManualInstructions } from '@/features/agent-apps/ManualInstructionsPanel';
import { useAgentApps } from '@/features/agent-apps/queries/useDeviceAgentSetup';
import type {
  DeviceSetupSession,
  OnboardingSessionValue,
} from '../core/OnboardingSession';
import {
  OnboardingPrimaryButton,
  OnboardingQuietAction,
} from './OnboardingActions';
import { OnboardingStepHeader } from './OnboardingStepHeader';

/** How many rows the search shows while it looks: about the list's visible height. */
const SEARCHED_ROWS = 8;

type Phase = 'choose' | 'adding' | 'added' | 'manual';

/** A client the user can tick: Crystal can write its entry there. */
const selectable = (status: McpClientStatus) =>
  status.installed &&
  (status.status === 'absent' ||
    status.status === 'outdated' ||
    status.status === 'configured');

/**
 * Crystal in the user's agent apps. It looks for the apps on this Mac, ticks every one it can add
 * itself to, and adds itself on one click; doing it by hand is the quiet way out, with each app's
 * own command. The choice is recorded for this device.
 */
export function McpSetupStep({
  session,
  device,
}: {
  readonly session: OnboardingSessionValue;
  readonly device: DeviceSetupSession;
}) {
  // Usually found already, while the questions were answered; opening the step looks again,
  // keeping what was found on screen meanwhile.
  const search = useAgentApps(device.setup, { refetchOnMount: 'always' });
  const [phase, setPhase] = useState<Phase>('choose');
  const [unticked, setUnticked] = useState<ReadonlySet<McpSetupClient>>(
    () => new Set(),
  );
  const [results, setResults] = useState<
    readonly McpClientConfiguration[] | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const last = session.steps[session.steps.length - 1] === session.current;
  const leave = last ? 'Start designing' : 'Continue';

  const found = (search.data?.clients ?? []).filter(
    (client) => client.installed,
  );
  const ticked = found.filter(
    (client) => selectable(client) && !unticked.has(client.client),
  );

  const record = async (
    choice: Parameters<DeviceSetupSession['record']>[0],
  ) => {
    setError(null);
    try {
      return await device.record(choice);
    } catch {
      setError('Could not save your setup. Please try again.');
      return null;
    }
  };
  const add = async () => {
    setPhase('adding');
    const answered = await record({
      mode: 'automatic',
      clients: ticked.map((client) => client.client),
    });
    if (answered) {
      setResults(answered);
      setPhase('added');
    } else setPhase('choose');
  };
  const finishManually = async () => {
    if (await record({ mode: 'manual' })) session.next();
  };

  if (phase === 'manual' && search.data)
    return (
      <>
        <OnboardingStepHeader
          title='Add Crystal yourself'
          description='One line in Terminal, or the config entry for any other app.'
        />
        <ManualInstructions
          entry={search.data.entry}
          initial={
            found.map((status) => status.client).find(isManualClient) ??
            'claude-code'
          }
        />
        <StepError error={error} />
        <div className='flex w-full flex-col gap-6'>
          <OnboardingPrimaryButton
            disabled={session.saving}
            onClick={finishManually}
          >
            Done
          </OnboardingPrimaryButton>
          <OnboardingQuietAction
            prompt='Changed your mind?'
            action='Add it for me'
            disabled={session.saving}
            onClick={() => setPhase(results ? 'added' : 'choose')}
          />
        </div>
      </>
    );

  return (
    <>
      <OnboardingStepHeader
        title='Connect MCP'
        description='Let your other apps control Crystal over MCP.'
      />
      {/* A failed look again keeps what was found; only a first look that failed says so. */}
      {search.isError && !search.data ? (
        <InlineNotice
          appearance='surface'
          severity='error'
          action={{ label: 'Try again', onClick: () => search.refetch() }}
        >
          Couldn’t look for agent apps on this Mac.
        </InlineNotice>
      ) : !search.data ? (
        <ClientList label='Looking for agent apps' busy>
          {/* The best known apps stand for the search; the list then holds what was found. */}
          {MCP_SETUP_CLIENTS.slice(0, SEARCHED_ROWS).map((client, index) => (
            <ClientRow key={client} client={client} index={index} scanning />
          ))}
        </ClientList>
      ) : found.length === 0 ? (
        <InlineNotice
          appearance='surface'
          severity='info'
          action={{ label: 'Look again', onClick: () => search.refetch() }}
        >
          No agent apps on this Mac yet. Install one, like Claude Code or Codex,
          and look again, or add Crystal to any app by hand.
        </InlineNotice>
      ) : (
        <ClientList label='Agent apps on this Mac'>
          {found.map((status, index) => (
            <ClientRow
              key={status.client}
              client={status.client}
              index={index}
              status={status}
              ticked={ticked.some((client) => client.client === status.client)}
              result={
                phase === 'adding'
                  ? 'pending'
                  : results?.find((result) => result.client === status.client)
              }
              disabled={phase !== 'choose' || session.saving}
              onToggle={() =>
                setUnticked((current) => {
                  const next = new Set(current);
                  if (!next.delete(status.client)) next.add(status.client);
                  return next;
                })
              }
            />
          ))}
        </ClientList>
      )}
      <p
        aria-live='polite'
        className='-mt-4 text-center text-[12px] leading-4 text-[var(--onboarding-text-tertiary)]'
      >
        {!search.data && !search.isError
          ? 'Looking for agent apps on this Mac…'
          : phase === 'added'
            ? addedSummary(results ?? [])
            : null}
      </p>
      <StepError error={error} />
      <div className='flex w-full flex-col gap-6'>
        {phase === 'added' ? (
          <OnboardingPrimaryButton
            disabled={session.saving}
            onClick={session.next}
          >
            {session.saving ? 'Saving…' : leave}
          </OnboardingPrimaryButton>
        ) : found.length === 0 && search.data ? (
          <OnboardingPrimaryButton onClick={() => setPhase('manual')}>
            Set up manually
          </OnboardingPrimaryButton>
        ) : (
          <OnboardingPrimaryButton
            disabled={
              !search.data ||
              ticked.length === 0 ||
              phase === 'adding' ||
              session.saving
            }
            onClick={add}
          >
            {phase === 'adding'
              ? 'Adding…'
              : ticked.length > 0
                ? `Add to ${ticked.length} ${ticked.length === 1 ? 'app' : 'apps'}`
                : 'Choose an app'}
          </OnboardingPrimaryButton>
        )}
        {search.data && phase !== 'adding' && found.length > 0 ? (
          <OnboardingQuietAction
            prompt={
              phase === 'added'
                ? 'Using another app?'
                : 'Rather do it yourself?'
            }
            action='Set up manually'
            disabled={session.saving}
            onClick={() => setPhase('manual')}
          />
        ) : null}
      </div>
    </>
  );
}

function addedSummary(results: readonly McpClientConfiguration[]): string {
  const added = results.filter((result) => result.status === 'configured');
  if (added.length === results.length)
    return 'Done. Start a new chat there, with Crystal open.';
  if (added.length === 0) return 'Crystal couldn’t be added. Try it by hand.';
  return 'Added where it could be. Add the rest by hand.';
}

function StepError({ error }: { readonly error: string | null }) {
  if (!error) return null;
  return (
    <p
      role='alert'
      className='text-center text-[13px] leading-[18px] text-[var(--danger)]'
    >
      {error}
    </p>
  );
}

function ClientList({
  label,
  busy,
  children,
}: {
  readonly label: string;
  readonly busy?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      role='group'
      aria-label={label}
      aria-busy={busy || undefined}
      // However many apps a Mac has, the step keeps its button in view: the list scrolls, and its
      // rows keep their height rather than shrinking to fit. The inset gives rows' shadows and
      // focus rings room inside the scroll box.
      className='-m-1 flex max-h-[min(300px,40vh)] w-[calc(100%+8px)] flex-col gap-2 overflow-y-auto overscroll-contain p-1 *:shrink-0'
    >
      {children}
    </div>
  );
}

/** Why a found app cannot be ticked, in its row. */
function unavailableDetail(status: McpClientStatus): string | null {
  if (status.status === 'conflict') return 'Has another “crystal” server';
  if (status.status === 'failed') return 'Couldn’t read its settings';
  return null;
}

function ClientRow({
  client,
  index,
  scanning,
  status,
  ticked = false,
  result,
  disabled,
  onToggle,
}: {
  readonly client: McpSetupClient;
  readonly index: number;
  readonly scanning?: boolean;
  readonly status?: McpClientStatus;
  readonly ticked?: boolean;
  readonly result?: McpClientConfiguration | 'pending';
  readonly disabled?: boolean;
  readonly onToggle?: () => void;
}) {
  const presentation = CLIENTS[client];
  const blocked = status ? unavailableDetail(status) : null;
  // Apps that run on this one's settings (Conductor, T3 Code) get Crystal with it.
  const via = alsoIn(status?.via ?? []);
  const detail =
    blocked ??
    (status?.status === 'configured' && !result
      ? 'Already added'
      : (via?.short ?? presentation.detail));
  const style = { '--onboarding-mcp-index': index } as CSSProperties;
  const mark = (
    <span
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--onboarding-chip)] text-[var(--onboarding-text)]',
        scanning && 'opacity-50',
      )}
    >
      <ClientMark client={client} />
    </span>
  );
  const text = (
    <span className='flex min-w-0 flex-1 items-baseline gap-2 text-[13px] leading-[18px]'>
      <span className='shrink-0 font-medium text-[var(--onboarding-text)]'>
        {presentation.name}
      </span>
      <span
        title={scanning || detail !== via?.short ? undefined : via.full}
        className='truncate text-[var(--onboarding-text-tertiary)]'
      >
        {scanning ? '' : detail}
      </span>
    </span>
  );
  const rowClass =
    'relative flex h-11 w-full items-center gap-3 rounded-[8px] bg-[var(--onboarding-surface)] px-2 text-left shadow-[var(--onboarding-shadow)]';
  if (scanning)
    return (
      <div
        aria-hidden='true'
        className={cn(rowClass, 'onboarding-mcp-scanning overflow-hidden')}
        style={style}
      >
        {mark}
        {text}
      </div>
    );
  return (
    <button
      type='button'
      role='checkbox'
      aria-checked={ticked}
      aria-label={`${presentation.name}, ${detail}`}
      disabled={disabled || blocked !== null}
      onClick={onToggle}
      className={cn(
        rowClass,
        'onboarding-mcp-row outline-none focus-visible:shadow-[0_0_0_2px_var(--onboarding-focus)]',
        !disabled && blocked === null && 'hover:bg-[var(--onboarding-hover)]',
        blocked !== null && 'opacity-60',
      )}
      style={style}
    >
      {mark}
      {text}
      <RowState ticked={ticked} result={result} blocked={blocked !== null} />
    </button>
  );
}

function RowState({
  ticked,
  result,
  blocked,
}: {
  readonly ticked: boolean;
  readonly result?: McpClientConfiguration | 'pending';
  readonly blocked: boolean;
}) {
  if (result === 'pending' && ticked)
    return (
      <span
        aria-hidden='true'
        className='onboarding-mcp-spinner size-4 shrink-0 rounded-full border-2 border-[var(--onboarding-chip)] border-t-[var(--onboarding-text)]'
      />
    );
  if (result && result !== 'pending') {
    const added = result.status === 'configured';
    return added ? (
      <span className='onboarding-mcp-check flex shrink-0 items-center gap-1 text-[12px] leading-4 font-medium text-[var(--onboarding-text-secondary)]'>
        <Check aria-hidden='true' className='size-3.5' />
        Added
      </span>
    ) : (
      <span className='flex shrink-0 items-center gap-1 text-[12px] leading-4 font-medium text-[var(--danger)]'>
        <AlertTriangle aria-hidden='true' className='size-3.5' />
        {result.status === 'conflict' ? 'Name taken' : 'Not added'}
      </span>
    );
  }
  if (blocked) return null;
  return (
    <span
      aria-hidden='true'
      className={cn(
        'flex size-[18px] shrink-0 items-center justify-center rounded-[5px] transition-colors duration-[var(--duration-fast,120ms)]',
        ticked
          ? 'onboarding-mcp-tick bg-[var(--onboarding-inverse)] text-[var(--onboarding-on-inverse)]'
          : 'shadow-[inset_0_0_0_1.5px_var(--onboarding-border-strong,rgb(0_0_0/0.2))]',
      )}
    >
      {ticked ? <Check className='size-3' strokeWidth={2.5} /> : null}
    </span>
  );
}
