import { ChevronLeft } from '@repo/ui-kit/icons';

/** The editor's Home chevron starts immediately after the macOS traffic lights. */
export const EDITOR_BACK_BUTTON_LEADING_OFFSET = 89;

const EDITOR_BACK_BUTTON_CLASS_NAME =
  'flex size-[30px] shrink-0 items-center justify-center rounded-[9px] text-foreground-secondary transition-[color,background-color,transform] hover:bg-app-control-hover hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

export function EditorBackButton({ onClick }: { onClick(): void }) {
  return (
    <button
      type='button'
      aria-label='Go to dashboard'
      title='Go to dashboard'
      className={EDITOR_BACK_BUTTON_CLASS_NAME}
      onClick={onClick}
    >
      <ChevronLeft aria-hidden='true' size={16} strokeWidth={1.75} />
    </button>
  );
}
