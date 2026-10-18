import { useOpenBrowserBeside } from '@/features/editor/ui/editor/components/useOpenBrowserBeside';
import { ChevronDown, Globe } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import type { SceneGraphLike } from '@repo/engine/scene';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { openNodesInBrowser } from '@/features/editor/core/operations/openNodesInBrowser';
import { openSelectionInFocus } from '@/features/editor/core/operations/interactive/openSelectionInFocus';
import { canOpenInBrowser } from '@/features/editor/core/operations/canOpenInBrowser';
import {
  focusAnchorIds,
  resolveFocusFrame,
} from '@/features/focus-mode/core/resolveFocusFrame';
import { FOCUS_SHORTCUT_ID, SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { formatShortcutKeys } from '@/shared/utils/keyboard';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

const FOCUS_KEYS = SHORTCUT_KEYS[FOCUS_SHORTCUT_ID]!;

function canFocusSelection(
  selection: PropertyPanelSelection,
  graph: SceneGraphLike | null,
): boolean {
  return (
    graph != null &&
    resolveFocusFrame(
      focusAnchorIds(selection.targets.map(({ target }) => target)),
      graph,
    ) !== null
  );
}

function canOpenSelectionInBrowser(selection: PropertyPanelSelection): boolean {
  return canOpenInBrowser({
    nodes: selection.nodes,
    targetCount: selection.targets.length,
  });
}

/** Whether the selection offers any preview: Focus, or opening it in the browser. */
export function canPreviewSelection(
  selection: PropertyPanelSelection,
  graph: SceneGraphLike | null,
): boolean {
  return (
    canFocusSelection(selection, graph) || canOpenSelectionInBrowser(selection)
  );
}

/**
 * Header action: preview the selection. The main button enters Focus on the
 * selection's top-level frame; the arrow opens the preview choices — Focus, and
 * Open in browser where the host has an embedded browser.
 */
export function PreviewSplitButton({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const canvas = useOptionalCanvasSession();
  const openBrowser = useOpenBrowserBeside();
  const graph = useSceneGraph();
  if (!canPreviewSelection(selection, graph)) return null;

  const canFocus = canFocusSelection(selection, graph);
  const focus = () => void openSelectionInFocus(canvas ?? undefined);
  const openInBrowser = () =>
    void openNodesInBrowser(
      {
        nodeIds: selection.nodeIds,
        openPreview: (document) => openBrowser(null, document),
      },
      canvas ?? undefined,
    );

  return (
    <div role='group' aria-label='Preview' className='flex items-center'>
      <button
        type='button'
        aria-label='Focus'
        title={`Focus (${formatShortcutKeys(FOCUS_KEYS)})`}
        disabled={!canFocus}
        onClick={focus}
        className={SECTION_HEADER_ACTION_CLASS}
      >
        <Globe size={14} aria-hidden='true' />
      </button>
      <ContextMenu>
        <ContextMenu.ButtonTrigger
          label='Preview options'
          className={SECTION_HEADER_ACTION_CLASS}
        >
          <ChevronDown size={10} aria-hidden='true' />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item
            disabled={!canFocus}
            onSelect={focus}
            shortcut={<MenuShortcutBadge keys={FOCUS_KEYS} />}
          >
            Focus
          </ContextMenu.Item>
          {canOpenSelectionInBrowser(selection) && (
            <ContextMenu.Item onSelect={openInBrowser}>
              Open in browser
            </ContextMenu.Item>
          )}
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
