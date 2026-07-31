import type { ComponentProps } from 'react';
import {
  menuCollectionClassName,
  type MenuCollectionInset,
} from './menuCollectionStyles';

interface MenuListProps extends ComponentProps<'ol'> {
  inset?: MenuCollectionInset;
}

export function MenuList({
  inset = 'standard',
  className,
  ...props
}: MenuListProps) {
  return (
    <ol
      {...props}
      className={menuCollectionClassName(inset, className)}
    />
  );
}
