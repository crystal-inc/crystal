import { cn } from '../utils/cn';

/** Above whatever opened it: a panel, a dialog, another picker. */
export const MENU_LAYER_CLASS_NAME = 'z-[1100] outline-none';

/** Lit by the pointer, by the arrow keys, or because the submenu it owns is open. */
const HIGHLIGHT_CLASS_NAME = 'bg-[var(--editor-list-hover)]';

/**
 * A row of a `MenuCard`. It is lit rather than outlined under the keyboard, and what is
 * in effect (`aria-checked`) keeps a quiet grey.
 */
export function menuRowClassName(
  {
    highlighted = false,
    disabled = false,
    destructive = false,
  }: {
    highlighted?: boolean;
    disabled?: boolean;
    destructive?: boolean;
  } = {},
  className?: string,
): string {
  return cn(
    'flex min-h-[30px] w-full shrink-0 items-center gap-2 rounded-[8px] px-2 py-[5px] text-left text-body leading-5 font-normal outline-none transition-colors aria-checked:bg-[var(--editor-list-control)]',
    disabled
      ? 'cursor-default text-[var(--app-label-faint)]'
      : cn(
          'cursor-pointer hover:bg-[var(--editor-list-hover)] focus-visible:bg-[var(--editor-list-hover)]',
          destructive
            ? 'text-[var(--floating-danger)]'
            : 'text-[var(--editor-list-text)]',
          highlighted && HIGHLIGHT_CLASS_NAME,
        ),
    className,
  );
}

/** The place of a row's icon, whatever size the icon was given. */
export const MENU_ICON_CLASS_NAME =
  'flex size-4 shrink-0 items-center justify-center [&>svg]:size-full';

/** Names the rows under it. */
export const MENU_LABEL_CLASS_NAME =
  'shrink-0 px-2 pt-1.5 pb-1 text-label leading-4 font-normal text-app-label-muted select-none';

/** Says something among the rows that cannot be picked. */
export const MENU_NOTE_CLASS_NAME =
  'px-2 py-1.5 text-label leading-4 font-normal text-app-label-muted select-none';

/** What a row says at its end: a shortcut, a mark. */
export const MENU_TRAILING_CLASS_NAME =
  'ml-auto flex shrink-0 items-center pl-4 text-caption leading-4 text-app-label-muted';

export const MENU_SEPARATOR_CLASS_NAME =
  'mx-2 my-1 h-px shrink-0 bg-[var(--app-hairline)]';
