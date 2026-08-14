import type { ComponentProps } from 'react';
import { menuItemClassName } from './menuItemClassName';

interface MenuLinkProps extends Omit<ComponentProps<'a'>, 'href'> {
  href: NonNullable<ComponentProps<'a'>['href']>;
  current?: boolean;
}

export function MenuLink({
  current = false,
  className,
  'aria-current': ariaCurrent,
  ...props
}: MenuLinkProps) {
  return (
    <a
      {...props}
      aria-current={current ? 'page' : ariaCurrent}
      className={menuItemClassName('interactive', className)}
    />
  );
}
