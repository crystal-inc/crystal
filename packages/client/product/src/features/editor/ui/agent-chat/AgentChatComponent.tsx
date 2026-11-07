import type { ExternalBrowserHost } from '@/platform';
import type { ReactNode } from 'react';
import type { AgentArtifact, AgentChatAction } from '@repo/api-contracts';
import { AgentChatActionCard } from './cards/AgentChatActionCard';

export type ChatComponentArtifact = Extract<AgentArtifact, { kind: 'ui' }>;
type ComponentArtifacts = {
  [Component in ChatComponentArtifact['component']]: Extract<
    ChatComponentArtifact,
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
}>;
type ComponentRenderers = {
  [Component in ChatComponentArtifact['component']]: (
    props: ComponentProps<Component>,
  ) => ReactNode;
};

const COMPONENT_RENDERERS: ComponentRenderers = {
  'action-card': (props) => <AgentChatActionCard {...props} />,
};

function renderComponent<Component extends ChatComponentArtifact['component']>(
  component: Component,
  props: ComponentProps<Component>,
) {
  return COMPONENT_RENDERERS[component](props);
}

/** Application-owned views render data; actions run only from user interaction. */
export function AgentChatComponent({
  artifact,
  onAction,
  externalBrowsers,
}: ComponentProps) {
  if (!Object.hasOwn(COMPONENT_RENDERERS, artifact.component)) {
    return (
      <div className='text-app-label-muted'>This component is unavailable.</div>
    );
  }
  return renderComponent(artifact.component, {
    artifact,
    onAction,
    externalBrowsers,
  });
}
