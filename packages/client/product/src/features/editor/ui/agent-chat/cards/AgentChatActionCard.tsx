import { useState } from 'react';
import type { AgentArtifact, AgentChatAction } from '@repo/api-contracts';
import type { ExternalBrowserHost } from '@/platform';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { ACTION_PRESENTATION, actionDestination } from './actionPresentation';
import { AgentChatBrowserMenu } from './AgentChatBrowserMenu';

export type ChatActionArtifact = Extract<
  AgentArtifact,
  { kind: 'ui'; component: 'action-card' }
>;

/** Agent content supplies data; the application owns every view and executable action. */
export function AgentChatActionCard({
  artifact,
  onAction,
  externalBrowsers,
}: Readonly<{
  artifact: ChatActionArtifact;
  onAction?: (action: AgentChatAction) => Promise<void>;
  externalBrowsers?: ExternalBrowserHost;
}>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presentation = ACTION_PRESENTATION[artifact.action.type];
  const Icon = presentation.icon;
  const description =
    artifact.description || actionDestination(artifact.action);
  const disabled = !onAction || pending;
  const run = async (action: () => Promise<void>) => {
    if (disabled) return;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'This action is unavailable.',
      );
    } finally {
      setPending(false);
    }
  };
  const openCard = () => {
    if (onAction) void run(() => onAction(artifact.action));
  };
  return (
    <div
      className='ai-chat-action-card flex w-full flex-col gap-2 rounded-[10px] border border-border bg-app-surface p-3.5 text-label leading-5'
      aria-busy={pending}
    >
      <div className='flex min-h-[50px] items-center gap-3'>
        <div className='flex size-[34px] shrink-0 items-center justify-center rounded-lg bg-app-tile'>
          <Icon size={19} aria-hidden='true' />
        </div>
        <div className='min-w-0 flex-1'>
          <OverflowFadeText className='font-medium' title={artifact.title}>
            {artifact.title}
          </OverflowFadeText>
          {description ? (
            <OverflowFadeText
              className='text-app-label-muted'
              title={description}
            >
              {description}
            </OverflowFadeText>
          ) : null}
        </div>
        <div className='flex shrink-0 items-center overflow-hidden rounded-[7px] border border-app-inverted bg-app-inverted'>
          <button
            type='button'
            disabled={disabled}
            className='flex h-[31px] items-center justify-center bg-app-inverted px-2.5 text-label text-app-inverted-foreground hover:brightness-110 disabled:cursor-default disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-foreground'
            onClick={openCard}
          >
            {pending ? presentation.pendingLabel : presentation.label}
          </button>
          {artifact.action.type === 'open-browser' ? (
            <AgentChatBrowserMenu
              url={artifact.action.url}
              browsers={externalBrowsers}
              disabled={disabled}
              run={run}
              onOpenInCrystal={openCard}
            />
          ) : null}
        </div>
      </div>
      {error ? (
        <div role='alert' className='text-app-label-muted'>
          {error}
        </div>
      ) : null}
      {!onAction ? (
        <div className='text-app-label-muted'>
          Open this conversation in its document to use this action.
        </div>
      ) : null}
    </div>
  );
}
