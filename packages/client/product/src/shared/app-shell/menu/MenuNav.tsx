import type { ComponentProps } from 'react';
import {
  menuCollectionClassName,
  type MenuCollectionInset,
} from './menuCollectionStyles';

interface MenuNavProps extends ComponentProps<'nav'> {
  inset?: MenuCollectionInset;
}

export function MenuNav({
  inset = 'standard',
  className,
  ...props
}: MenuNavProps) {
  return (
    <nav
      {...props}
      className={menuCollectionClassName(inset, className)}
    />
  );
}
