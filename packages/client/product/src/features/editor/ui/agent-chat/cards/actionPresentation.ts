import type { AgentChatAction } from '@repo/api-contracts';
import { Folder, Globe, Play, type IconComponent } from '@repo/ui-kit/icons';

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
  'open-focus': { icon: Play, label: 'Open', pendingLabel: 'Opening…' },
  'open-browser': { icon: Globe, label: 'Open', pendingLabel: 'Opening…' },
} satisfies Record<AgentChatAction['type'], ActionPresentation>;

/** Descriptions stay optional; the destination is enough when the agent supplies only a title. */
export function actionDestination(action: AgentChatAction): string | undefined {
  switch (action.type) {
    case 'connect-project':
      return action.directory;
    case 'open-focus':
      return 'Animations in Focus mode';
    case 'open-browser': {
      try {
        return new URL(action.url).host;
      } catch {
        return undefined;
      }
    }
  }
}
