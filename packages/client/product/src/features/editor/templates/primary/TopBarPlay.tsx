import { Play } from '@repo/ui-kit/icons';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from './topBarStyles';

/**
 * Trailing action of the top bar: run the workspace preview. It closes the bar
 * — after the resource cluster — so the "leave the editor and look at the
 * result" action is the last thing on the row rather than sitting next to the
 * workspace name it has nothing to do with.
 */
export function TopBarPlay() {
  return (
    <button
      type='button'
      aria-label='Play preview'
      className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
    >
      <Play
        aria-hidden='true'
        size={14}
        strokeWidth={1.75}
        fill='currentColor'
      />
    </button>
  );
}
