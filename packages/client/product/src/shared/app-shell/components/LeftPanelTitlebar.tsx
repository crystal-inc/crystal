import { TitlebarControls } from '../controls/TitlebarControls';
import { APP_SHELL_BAR_HEIGHT } from '../metrics';

export function LeftPanelTitlebar() {
  return (
    <div
      className='relative flex shrink-0 items-center'
      style={{ height: APP_SHELL_BAR_HEIGHT }}
    >
      <div
        aria-hidden='true'
        className='macos-titlebar-drag-region inset-0'
        data-tauri-drag-region
      />
      <TitlebarControls />
    </div>
  );
}
