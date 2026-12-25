import { ACTIVE_SURFACE_CLASS } from '@repo/ui-kit/buttons/activeSurface';
import {
  readCodeProjectPreviewReference,
  type AgentChatAction,
} from '@repo/api-contracts';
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
  pending,
  run,
}: Readonly<{
  artifact: ChatActionArtifact;
  onAction?: (action: AgentChatAction) => Promise<void>;
  resolveBrowserUrl?: () => Promise<string>;
  externalBrowsers?: ExternalBrowserHost;
  pending: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}>) {
  const action = artifact.action;
  const presentation = ACTION_PRESENTATION[action.type];
  const Icon = presentation.icon;
  const projectPreview =
    action.type === 'open-browser' &&
    readCodeProjectPreviewReference(artifact.references) !== undefined;
  const description =
    artifact.description ||
    (projectPreview ? undefined : actionDestination(action));
  const disabled = !onAction || pending;
  const openCard = () => {
    if (onAction) void run(() => onAction(action));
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
      <div
        className={`flex shrink-0 items-center rounded-lg ${ACTIVE_SURFACE_CLASS}`}
      >
        <button
          type='button'
          disabled={disabled}
          className='flex h-8 items-center justify-center px-2.5 text-label hover:opacity-80 disabled:cursor-default disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-foreground'
          onClick={openCard}
        >
          {pending ? presentation.pendingLabel : presentation.label}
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
