import { useProjectsSidebar } from '@/features/editor/core/hooks/useEditorChrome';
import {
  useSidebarPanel,
  type SidebarPanel,
} from '@/shared/app-shell/sidebar/useSidebarPanel';

/**
 * The Projects sidebar as the reader keeps it. The loading surface and the
 * editor read the same one, so the container stays where it is as the editor
 * takes over.
 */
export function useProjectsSidebarPanel(): SidebarPanel {
  return useSidebarPanel(useProjectsSidebar());
}
