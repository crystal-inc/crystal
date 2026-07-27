import { TITLEBAR_HEIGHT } from './metrics';

/**
 * The window-drag strip across the top of the docked left panel.
 *
 * Platform-conditional by CSS, not by JavaScript: the `.macos-titlebar-drag-region`
 * rule keeps it `display: none` everywhere and the native shell's `.native-macos`
 * root class turns it on (see `styles/index.css`). `data-tauri-drag-region` is
 * inert in a browser, so the same markup ships to every target.
 */
export function TitlebarDragRegion() {
  return (
    <div
      aria-hidden='true'
      className='macos-titlebar-drag-region'
      data-tauri-drag-region
      style={{ height: TITLEBAR_HEIGHT }}
    />
  );
}

/** Top padding that keeps panel content clear of the drag strip. Resolves to
 *  `0px` off macOS, so the same style is safe on every target. */
export const TITLEBAR_INSET_STYLE = {
  paddingTop: 'var(--macos-titlebar-panel-inset, 0px)',
} as const;
