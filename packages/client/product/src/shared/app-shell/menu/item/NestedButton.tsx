import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { menuItemClassName } from './menuItemClassName';

export function MenuNestedButton({
  type = 'button',
  className,
  ...props
}: ComponentProps<'button'>) {
  return (
    <button
      {...props}
      type={type}
      className={menuItemClassName('interactive', cn('pl-7', className))}
    />
  );
}
