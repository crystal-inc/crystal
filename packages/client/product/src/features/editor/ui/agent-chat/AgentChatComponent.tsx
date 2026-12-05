import type { ExternalBrowserHost } from '@/platform';
import { useRef, useState, type ReactNode } from 'react';
import { AgentChatActionCard } from './cards/AgentChatActionCard';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import type { CurrentChatComponentArtifact } from '@/features/agent/domain/agentArtifacts';

export type ChatComponentArtifact = CurrentChatComponentArtifact;
type ComponentArtifacts = {
  [Component in CurrentChatComponentArtifact['component']]: Extract<
    CurrentChatComponentArtifact,
    { component: Component }
  >;
};
type ComponentProps<
  Component extends ChatComponentArtifact['component'] =
    ChatComponentArtifact['component'],
> = Readonly<{
  artifact: ComponentArtifacts[Component];
  externalBrowsers?: ExternalBrowserHost;
  onAction?: (action: ComponentArtifacts[Component]['action']) => Promise<void>;
  connected?: boolean;
  errorAction?: Readonly<{ label: string; onClick: () => void }>;
  resolveBrowserUrl?: () => Promise<string>;
}>;
type ComponentExecution = Readonly<{
  pending: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}>;
type ComponentRenderers = {
  [Component in ChatComponentArtifact['component']]: (
    props: ComponentProps<Component> & ComponentExecution,
  ) => ReactNode;
};

const COMPONENT_RENDERERS: ComponentRenderers = {
  'action-card': (props) => <AgentChatActionCard {...props} />,
};

function renderComponent<Component extends ChatComponentArtifact['component']>(
  component: Component,
  props: ComponentProps<Component> & ComponentExecution,
) {
  return COMPONENT_RENDERERS[component](props);
}

/** Application-owned views render data; actions run only from user interaction. */
export function AgentChatComponent(props: ComponentProps) {
  const { artifact } = props;
  if (!Object.hasOwn(COMPONENT_RENDERERS, artifact.component)) {
    return (
      <div className='text-app-label-muted'>This component is unavailable.</div>
    );
  }
  return (
    <AgentChatComponentFrame key={artifact.id} {...props} artifact={artifact} />
  );
}

function AgentChatComponentFrame({ errorAction, ...props }: ComponentProps) {
  const [state, setState] = useState<'idle' | 'pending' | { error: string }>(
    'idle',
  );
  const inFlight = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (inFlight.current || !props.onAction || props.connected) return;
    inFlight.current = true;
    setState('pending');
    try {
      await action();
      setState('idle');
    } catch (error) {
      setState({
        error:
          error instanceof Error && error.message
            ? error.message
            : 'This action is unavailable.',
      });
    } finally {
      inFlight.current = false;
    }
  };

  const pending = state === 'pending';
  return (
    <div
      className='ai-chat-component flex w-full flex-col gap-2 rounded-[10px] border border-border bg-app-surface p-3.5 text-label leading-5'
      aria-busy={pending}
    >
      {renderComponent(props.artifact.component, { ...props, pending, run })}
      {typeof state === 'object' && !props.connected ? (
        <div className='flex flex-wrap items-baseline gap-x-2'>
          <p role='alert' className='text-app-label-muted'>
            <TextWithLinks text={state.error} external />
          </p>
          {errorAction ? (
            <button
              type='button'
              className='text-app-label-muted underline'
              onClick={errorAction.onClick}
            >
              {errorAction.label}
            </button>
          ) : null}
        </div>
      ) : null}
      {!props.onAction ? (
        <div className='text-app-label-muted'>
          Open this conversation in its document to use this action.
        </div>
      ) : null}
    </div>
  );
}
