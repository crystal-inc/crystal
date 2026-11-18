import type { CurrentChatComponentArtifact } from '@/features/agent/domain/agentArtifacts';
import {
  Code,
  Folder,
  Frame,
  Globe,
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
  'open-code-mode': { icon: Code, label: 'Open', pendingLabel: 'Opening…' },
  'open-design-mode': { icon: Frame, label: 'Open', pendingLabel: 'Opening…' },
  'open-browser': {
    icon: Globe,
    label: 'Show preview',
    pendingLabel: 'Opening…',
  },
} satisfies Record<
  CurrentChatComponentArtifact['action']['type'],
  ActionPresentation
>;

/** Descriptions stay optional; the destination is enough when the agent supplies only a title. */
export function actionDestination(
  action: CurrentChatComponentArtifact['action'],
): string | undefined {
  switch (action.type) {
    case 'connect-project':
      if ('directory' in action) return action.directory;
      if ('repositoryUrl' in action)
        return action.repositoryUrl.slice('https://github.com/'.length);
      return 'Choose a project from the chat menu';
    case 'open-code-mode':
      return action.projectId && action.previewAttemptId
        ? 'Open the running project preview'
        : 'Work on code and preview changes';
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
