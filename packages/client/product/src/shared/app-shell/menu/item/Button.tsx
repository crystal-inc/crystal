import type { ComponentProps } from 'react';
import { menuItemClassName, type MenuItemEmphasis } from './menuItemClassName';

interface MenuButtonProps extends ComponentProps<'button'> {
  pressed?: boolean;
  emphasis?: MenuItemEmphasis;
}

export function MenuButton({
  pressed,
  emphasis,
  type = 'button',
  className,
  'aria-pressed': ariaPressed,
  ...props
}: MenuButtonProps) {
  return (
    <button
      {...props}
      type={type}
      aria-pressed={pressed ?? ariaPressed}
      className={menuItemClassName('interactive', className, { emphasis })}
    />
  );
}
