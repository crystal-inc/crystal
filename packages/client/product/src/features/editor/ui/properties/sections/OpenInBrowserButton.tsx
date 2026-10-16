import { useOpenBrowserBeside } from '@/features/editor/ui/editor/components/useOpenBrowserBeside';
import { Globe } from '@repo/ui-kit/icons';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { getClientHost } from '@/platform/clientHostRegistry';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { openNodesInBrowser } from '@/features/editor/core/operations/openNodesInBrowser';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

/** Whether the selection can be opened as a browser preview: a host with an
 *  embedded browser, and only concrete, non-slice nodes. */
export function canOpenSelectionInBrowser(
  selection: PropertyPanelSelection,
): boolean {
  return (
    !!getClientHost().browser &&
    selection.nodeIds.length > 0 &&
    selection.nodeIds.length === selection.targets.length &&
    !selection.nodes.some((node) => node.type === 'slice')
  );
}

/** Header action: open the selected nodes as a preview in the browser pane. */
export function OpenInBrowserButton({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const canvas = useOptionalCanvasSession();
  const openBrowser = useOpenBrowserBeside();
  if (!canOpenSelectionInBrowser(selection)) return null;
  return (
    <button
      type='button'
      aria-label='Open in browser'
      title='Open in browser'
      onClick={() =>
        void openNodesInBrowser(
          {
            nodeIds: selection.nodeIds,
            openPreview: (document) => openBrowser(null, document),
          },
          canvas ?? undefined,
        )
      }
      className={SECTION_HEADER_ACTION_CLASS}
    >
      <Globe size={14} aria-hidden='true' />
    </button>
  );
}
