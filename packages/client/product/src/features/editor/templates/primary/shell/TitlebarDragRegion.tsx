import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';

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
      style={{ height: APP_SHELL_BAR_HEIGHT }}
    />
  );
}
