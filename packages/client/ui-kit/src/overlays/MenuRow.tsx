import { type ComponentPropsWithRef, type JSX, type ReactNode } from 'react';
import {
  MENU_ICON_CLASS_NAME,
  MENU_TRAILING_CLASS_NAME,
  menuRowClassName,
} from './menuStyles';

interface MenuRowProps extends ComponentPropsWithRef<'button'> {
  /** Decorative glyph, whatever size it was given; not part of the name. */
  icon?: ReactNode;
  /** What the row says at its end: a shortcut, a mark. Not part of the name. */
  trailing?: ReactNode;
  destructive?: boolean;
  /** Lit without the pointer: list navigation is on it. */
  highlighted?: boolean;
}

/** One row to pick on a `MenuCard`. */
export function MenuRow({
  icon,
  trailing,
  destructive,
  highlighted,
  className,
  children,
  ...props
}: MenuRowProps): JSX.Element {
  return (
    <button
      type='button'
      {...props}
      className={menuRowClassName(
        { disabled: props.disabled, destructive, highlighted },
        className,
      )}
    >
      {icon ? (
        <span aria-hidden='true' className={MENU_ICON_CLASS_NAME}>
          {icon}
        </span>
      ) : null}
      {children}
      {trailing === undefined ? null : (
        <span aria-hidden='true' className={MENU_TRAILING_CLASS_NAME}>
          {trailing}
        </span>
      )}
    </button>
  );
}
