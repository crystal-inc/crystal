import { SelectPoint3d } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from './topBarStyles';

/**
 * Trailing action of the top bar: toggle the Tokens panel. It stands where
 * the preview's Play did, last on the row; pressed while the panel is open.
 */
export function TopBarTokensButton({
  pressed,
  onClick,
}: {
  readonly pressed: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Tooltip label='Tokens'>
      <button
        type='button'
        aria-pressed={pressed}
        onClick={onClick}
        className={`${TOP_BAR_ICON_BUTTON_CLASS_NAME} aria-pressed:bg-app-control-hover aria-pressed:text-foreground`}
      >
        <SelectPoint3d aria-hidden='true' size={16} strokeWidth={1.75} />
      </button>
    </Tooltip>
  );
}
