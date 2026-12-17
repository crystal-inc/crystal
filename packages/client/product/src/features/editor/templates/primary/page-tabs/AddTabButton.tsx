import { Plus } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { PAGE_STRIP_FOCUS_RING_CLASS_NAME } from './styles';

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
    <Tooltip text={label}>
      <button
        type='button'
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={`editor-tab-add group flex h-[30px] shrink-0 items-center rounded-[9px] text-label font-[420] whitespace-nowrap text-app-label-muted transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-40 ${PAGE_STRIP_FOCUS_RING_CLASS_NAME}`}
      >
        <Plus
          size={14}
          strokeWidth={1.75}
          aria-hidden='true'
          className='text-app-label-faint transition-colors group-hover:text-foreground'
        />
        <span className='editor-tab-add-label'>{label}</span>
      </button>
    </Tooltip>
  );
}
