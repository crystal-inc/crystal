import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import type { ExternalBrowserHost } from '@/platform';
import { useRef, useState, type ReactNode } from 'react';
import type { AgentChatAction } from '@repo/api-contracts';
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
  onAction?: (action: AgentChatAction) => Promise<void>;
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

function ComponentView(props: ComponentProps & ComponentExecution) {
  return renderComponent(props.artifact.component, props);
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

function AgentChatComponentFrame(props: ComponentProps) {
  const [state, setState] = useState<'idle' | 'pending' | { error: string }>(
    'idle',
  );
  const inFlight = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (inFlight.current || !props.onAction) return;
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
      className={`ai-chat-component flex w-full flex-col gap-2 rounded-[12px] p-3.5 text-label leading-5 ${FIELD_SURFACE_CLASS}`}
      aria-busy={pending}
    >
      <ComponentView {...props} pending={pending} run={run} />
      {typeof state === 'object' ? (
        <p role='alert' className='text-app-label-muted'>
          <TextWithLinks text={state.error} />
        </p>
      ) : null}
      {!props.onAction ? (
        <div className='text-app-label-muted'>
          Open this conversation in its document to use this action.
        </div>
      ) : null}
    </div>
  );
}
