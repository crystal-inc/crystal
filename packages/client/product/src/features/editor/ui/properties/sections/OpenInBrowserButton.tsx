import { useOpenBrowserBeside } from '@/features/editor/ui/editor/components/useOpenBrowserBeside';
import { Globe } from '@repo/ui-kit/icons';
import { getClientHost } from '@/platform/clientHostRegistry';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { openNodesInBrowser } from '@/features/editor/core/operations/openNodesInBrowser';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

export function OpenInBrowserButton({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const canvas = useOptionalCanvasSession();
  const openBrowser = useOpenBrowserBeside();
  if (
    !getClientHost().browser ||
    selection.nodeIds.length === 0 ||
    selection.nodeIds.length !== selection.targets.length ||
    selection.nodes.some((node) => node.type === 'slice')
  )
    return null;
  return (
    <div className='px-3 pb-2'>
      <button
        type='button'
        onClick={() =>
          void openNodesInBrowser(
            {
              nodeIds: selection.nodeIds,
              openPreview: (document) => openBrowser(null, document),
            },
            canvas ?? undefined,
          )
        }
        className='flex h-control w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-control text-foreground transition-colors hover:bg-surface-hover'
        style={{ background: 'var(--panel-input-bg)' }}
      >
        <Globe size={14} aria-hidden='true' />
        Open in browser
      </button>
    </div>
  );
}
