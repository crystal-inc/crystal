import { Plus } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
} from './styles';

export function AddTabButton({
  label,
  onClick,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip label={label}>
      <button
        type='button'
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          'flex size-[26px] shrink-0 items-center justify-center text-app-label-muted transition-colors hover:bg-app-control-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
          PAGE_TAB_RADIUS_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <Plus size={16} strokeWidth={1.5} aria-hidden='true' />
      </button>
    </Tooltip>
  );
}
