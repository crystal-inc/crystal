import { readCodeProjectPreviewReference } from '@repo/api-contracts';
import type { AgentChatItemView } from './agentChatView';

type Text = Extract<AgentChatItemView, { kind: 'text' }>;
type Component = Extract<AgentChatItemView, { kind: 'ui' }>;

/** Published UI belongs below the reply; tool timing and Markdown cannot move it into prose. */
export function placeAgentComponents(
  items: readonly AgentChatItemView[],
  finalMessage: Text | null,
): Readonly<{ components: readonly Component[]; finalMessage: Text | null }> {
  const components = new Map<string, Component>();
  const collect = (items: readonly AgentChatItemView[]): void => {
    for (const item of items) {
      switch (item.kind) {
        case 'ui': {
          const previous = components.get(item.artifact.id);
          if (
            previous &&
            readCodeProjectPreviewReference(previous.artifact.references) &&
            !readCodeProjectPreviewReference(item.artifact.references)
          )
            break;
          components.set(item.artifact.id, item);
          break;
        }
        case 'child':
          collect(item.items);
          break;
        case 'tool':
          collect(item.subagents);
          break;
      }
    }
  };
  collect(items);
  return { components: [...components.values()], finalMessage };
}
