import { MENU_SEPARATOR_CLASS_NAME, MenuRow } from '@repo/ui-kit/overlays';
import { formatShortcutKeys, modKeySymbol } from '@/shared/utils/keyboard';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import {
  fitCanvas,
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';

export function formatZoomShortcut(
  key: string,
  userAgent = navigator.userAgent,
): string {
  return `${modKeySymbol(userAgent)}${key}`;
}

function ZoomAction({
  label,
  shortcut,
  onClick,
}: {
  label: string;
  shortcut: string;
  onClick: () => void;
}) {
  return (
    <MenuRow onClick={onClick} trailing={shortcut}>
      {label}
    </MenuRow>
  );
}

/** The view menu behind the zoom capsule. Actions route through the shared
 *  `zoomActions` module, so the menu and the keyboard shortcuts can't drift. */
export function ZoomPanel() {
  const canvas = useOptionalCanvasSession() ?? undefined;

  return (
    <section
      id='zoom-panel'
      aria-label='View and zoom options'
      className='flex flex-col gap-px'
    >
      <ZoomAction
        label='Zoom in'
        shortcut={formatZoomShortcut('+')}
        onClick={() => zoomIn(canvas?.binding)}
      />
      <ZoomAction
        label='Zoom out'
        shortcut={formatZoomShortcut('−')}
        onClick={() => zoomOut(canvas?.binding)}
      />
      <ZoomAction
        label='Zoom to 100%'
        shortcut={formatZoomShortcut('0')}
        onClick={() => zoomTo100(canvas?.binding)}
      />
      <div aria-hidden='true' className={MENU_SEPARATOR_CLASS_NAME} />
      <ZoomAction
        label='Fit canvas'
        shortcut={formatShortcutKeys(['shift', '1'])}
        onClick={() => fitCanvas(canvas)}
      />
    </section>
  );
}
