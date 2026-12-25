import { useAgentPanelAvailable } from '@/features/product-access/useProductAccess';
import { useWorkSpace } from '../WorkSpaceContext';
import { SidebarChats } from './SidebarChats';

/** The open file's chats, under its row. */
export function OpenFileChats() {
  const { documentId } = useWorkSpace();
  const available = useAgentPanelAvailable();
  return available ? <SidebarChats key={documentId} /> : null;
}
