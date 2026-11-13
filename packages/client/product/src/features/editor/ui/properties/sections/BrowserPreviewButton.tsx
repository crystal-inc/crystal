import { useOpenBrowserPreviewSpace } from '@/features/editor/ui/editor/components/useOpenBrowserPreviewSpace';
import { Globe } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { canOpenInBrowser } from '@/features/editor/core/operations/canOpenInBrowser';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

export function canPreviewSelection(
  selection: PropertyPanelSelection,
): boolean {
  return canOpenInBrowser({
    nodes: selection.nodes,
    targetCount: selection.targets.length,
  });
}

/** Open the selected layers in the host's embedded browser. */
export function BrowserPreviewButton({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const canvas = useOptionalCanvasSession();
  const openBrowser = useOpenBrowserPreviewSpace();
  const graph = useSceneGraph();
  if (!canPreviewSelection(selection)) return null;

  return (
    <Tooltip label='Open in browser' size='default'>
      <button
        type='button'
        onClick={() => openBrowser(selection.nodeIds, graph, canvas)}
        className={`${SECTION_HEADER_ACTION_CLASS} !text-foreground disabled:cursor-default disabled:opacity-40`}
      >
        <Globe size={14} aria-hidden='true' />
      </button>
    </Tooltip>
  );
}
