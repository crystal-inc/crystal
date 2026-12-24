import { useAgentPanelAvailable } from '@/features/product-access/useProductAccess';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import { Compose } from '@repo/ui-kit/icons';
import { useWorkSpace } from '../WorkSpaceContext';

/** Starts a chat about the open file. */
export function NewChatRow() {
  const { canCreateChat, newChat } = useWorkSpace();
  if (!useAgentPanelAvailable()) return null;
  return (
    <SidebarRow
      icon={Compose}
      label='New chat'
      data-tour-anchor='agents'
      disabled={!canCreateChat}
      onClick={() => newChat()}
    />
  );
}

/** The same row while the file is still opening, so the list under it stays put. */
export function OpeningNewChatRow() {
  if (!useAgentPanelAvailable()) return null;
  return <SidebarRow icon={Compose} label='New chat' disabled />;
}
