import { useAgentPanelAvailable } from '@/features/product-access/useProductAccess';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { SidebarPlusButton } from '@/shared/app-shell/sidebar/SidebarPlusButton';

/** At the end of a project's row: starts a chat in that project. */
export function NewChatButton({
  project,
  disabled,
  onClick,
}: {
  project: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  if (!useAgentPanelAvailable()) return null;
  return (
    <SidebarPlusButton
      label='New chat'
      aria-label={`New chat in ${project}`}
      disabled={disabled}
      onClick={onClick}
      {...REPLAY_PRIVATE}
    />
  );
}
