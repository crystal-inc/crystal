import { useOpenBrowserBeside } from '@/features/editor/ui/editor/components/useOpenBrowserBeside';
import { ChevronDown, Globe, Maximize2 } from '@repo/ui-kit/icons';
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
 * The preview control's own look: the header action's box, but in the text
 * colour rather than muted, so the two halves read as one dark control.
 */
const PREVIEW_ACTION_CLASS = `${SECTION_HEADER_ACTION_CLASS} !text-foreground disabled:cursor-default disabled:opacity-40`;

/**
 * Header action: preview the selection. The main button opens it in the
 * embedded browser where the host has one, and enters Focus otherwise; the
 * arrow lists every preview the selection offers.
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
  const canBrowse = canOpenSelectionInBrowser(selection);
  const focus = () => void openSelectionInFocus(canvas ?? undefined);
  const openInBrowser = () =>
    void openNodesInBrowser(
      {
        nodeIds: selection.nodeIds,
        openPreview: (document) => openBrowser(null, document),
      },
      canvas ?? undefined,
    );
  const focusTitle = `Focus (${formatShortcutKeys(FOCUS_KEYS)})`;

  return (
    <div role='group' aria-label='Preview' className='flex items-center'>
      {canBrowse ? (
        <button
          type='button'
          aria-label='Open in browser'
          title='Open in browser'
          onClick={openInBrowser}
          className={PREVIEW_ACTION_CLASS}
        >
          <Globe size={14} aria-hidden='true' />
        </button>
      ) : (
        <button
          type='button'
          aria-label='Focus'
          title={focusTitle}
          disabled={!canFocus}
          onClick={focus}
          className={PREVIEW_ACTION_CLASS}
        >
          <Maximize2 size={14} aria-hidden='true' />
        </button>
      )}
      <ContextMenu appearance='inverted'>
        <ContextMenu.ButtonTrigger
          label='Preview options'
          className={PREVIEW_ACTION_CLASS}
        >
          <ChevronDown size={10} aria-hidden='true' />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          {canBrowse && (
            <ContextMenu.Item icon={<Globe />} onSelect={openInBrowser}>
              Open in browser
            </ContextMenu.Item>
          )}
          <ContextMenu.Item
            icon={<Maximize2 />}
            disabled={!canFocus}
            onSelect={focus}
            shortcut={formatShortcutKeys(FOCUS_KEYS)}
          >
            Focus
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
