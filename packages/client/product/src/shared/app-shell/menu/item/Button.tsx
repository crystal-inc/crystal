import type { ComponentProps } from 'react';
import { menuItemClassName } from './menuItemClassName';

interface MenuButtonProps extends ComponentProps<'button'> {
  pressed?: boolean;
}

export function MenuButton({
  pressed,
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
      className={menuItemClassName('interactive', className)}
    />
  );
}
