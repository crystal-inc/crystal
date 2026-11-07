import type { AgentArtifact, AgentChatAction } from '@repo/api-contracts';
import {
  Code,
  Folder,
  Frame,
  Globe,
  Play,
  type IconComponent,
} from '@repo/ui-kit/icons';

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
  'open-code-mode': { icon: Code, label: 'Open', pendingLabel: 'Opening…' },
  'open-design-mode': { icon: Frame, label: 'Open', pendingLabel: 'Opening…' },
  'open-browser': { icon: Globe, label: 'Open', pendingLabel: 'Opening…' },
} satisfies Record<AgentChatAction['type'], ActionPresentation>;

/** Descriptions stay optional; the destination is enough when the agent supplies only a title. */
export function actionDestination(
  action: Extract<AgentArtifact, { kind: 'ui' }>['action'],
): string | undefined {
  switch (action.type) {
    case 'connect-project':
      if ('directory' in action) return action.directory;
      if ('repositoryUrl' in action)
        return action.repositoryUrl.slice('https://github.com/'.length);
      return 'Choose a project from the chat menu';
    case 'open-focus':
      return 'Animations in Focus mode';
    case 'open-code-mode':
      return 'Work on code and preview changes';
    case 'open-design-mode':
      return 'Work on the canvas';
    case 'open-browser': {
      try {
        return new URL(action.url).host;
      } catch {
        return undefined;
      }
    }
  }
}
