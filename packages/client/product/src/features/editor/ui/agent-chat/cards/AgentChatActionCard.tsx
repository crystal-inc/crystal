import { readCodeProjectPreviewReference } from '@repo/api-contracts';
import type { CurrentChatComponentArtifact } from '@/features/agent/domain/agentArtifacts';
import type { ExternalBrowserHost } from '@/platform';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import { ACTION_PRESENTATION, actionDestination } from './actionPresentation';
import { AgentChatBrowserMenu } from './AgentChatBrowserMenu';

export type ChatActionArtifact = Extract<
  CurrentChatComponentArtifact,
  { kind: 'ui'; component: 'action-card' }
>;

/** Agent content supplies data; the application owns every view and executable action. */
export function AgentChatActionCard({
  artifact,
  onAction,
  resolveBrowserUrl,
  externalBrowsers,
  connected,
  pending,
  run,
}: Readonly<{
  artifact: ChatActionArtifact;
  onAction?: (action: ChatActionArtifact['action']) => Promise<void>;
  resolveBrowserUrl?: () => Promise<string>;
  externalBrowsers?: ExternalBrowserHost;
  connected?: boolean;
  pending: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}>) {
  const action = artifact.action;
  const presentation = ACTION_PRESENTATION[action.type];
  const Icon = presentation.icon;
  const isConnection = action.type === 'connect-project';
  const repositoryLink = isConnection && 'repositoryUrl' in action;
  const missingTarget =
    isConnection && !('directory' in action) && !('repositoryUrl' in action);
  const projectPreview =
    action.type === 'open-browser' &&
    readCodeProjectPreviewReference(artifact.references) !== undefined;
  const destination = projectPreview ? undefined : actionDestination(action);
  const description = isConnection
    ? destination
    : artifact.description || destination;
  const disabled = !onAction || pending || connected || missingTarget;
  const openCard = () => {
    if (!onAction || missingTarget) return;
    void run(() => onAction(action));
  };
  return (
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
            <TextWithLinks text={description} />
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
          {connected
            ? 'Connected'
            : repositoryLink
              ? 'Use in chat'
              : pending
                ? presentation.pendingLabel
                : presentation.label}
        </button>
        {artifact.action.type === 'open-browser' ? (
          <AgentChatBrowserMenu
            url={artifact.action.url}
            resolveUrl={resolveBrowserUrl}
            browsers={externalBrowsers}
            disabled={disabled}
            run={run}
            onOpenInCrystal={openCard}
          />
        ) : null}
      </div>
    </div>
  );
}
