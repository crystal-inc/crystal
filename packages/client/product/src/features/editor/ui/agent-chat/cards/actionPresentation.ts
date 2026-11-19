import type { AgentChatAction } from '@repo/api-contracts';
import { Folder, Globe, type IconComponent } from '@repo/ui-kit/icons';

type ActionPresentation = Readonly<{
  icon: IconComponent;
  label: string;
  pendingLabel: string;
}>;

export const ACTION_PRESENTATION = {
  'connect-project': {
    icon: Folder,
    label: 'Connect',
    pendingLabel: 'Connecting…',
  },
  'open-browser': {
    icon: Globe,
    label: 'Show preview',
    pendingLabel: 'Opening…',
  },
} satisfies Record<AgentChatAction['type'], ActionPresentation>;

/** Descriptions stay optional; the destination is enough when the agent supplies only a title. */
export function actionDestination(action: AgentChatAction): string | undefined {
  switch (action.type) {
    case 'connect-project':
      return action.directory;
    case 'open-browser': {
      try {
        return new URL(action.url).host;
      } catch {
        return undefined;
      }
    }
  }
}
