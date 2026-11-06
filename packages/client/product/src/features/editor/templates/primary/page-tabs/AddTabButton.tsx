import { Plus } from '@repo/ui-kit/icons';
import { PAGE_STRIP_FOCUS_RING_CLASS_NAME } from './styles';

export function AddTabButton({
  label,
  title = label,
  onClick,
}: {
  label: string;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type='button'
      title={title}
      aria-label={label}
      onClick={onClick}
      className={`editor-tab-add flex h-[30px] shrink-0 items-center rounded-[9px] text-label font-[420] whitespace-nowrap text-app-label-faint transition-colors hover:text-foreground ${PAGE_STRIP_FOCUS_RING_CLASS_NAME}`}
    >
      <Plus size={14} strokeWidth={1.75} aria-hidden='true' />
      <span className='editor-tab-add-label'>{label}</span>
    </button>
  );
}
