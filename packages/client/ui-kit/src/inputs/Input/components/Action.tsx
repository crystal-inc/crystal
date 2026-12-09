import { type ButtonHTMLAttributes } from 'react';
import { cn } from '../../../utils/cn';

type ActionProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'>;

export function Action({ children, className, ...props }: ActionProps) {
  return (
    <button
      type='button'
      {...props}
      className={cn('flex min-w-0 items-center', className)}
    >
      {children}
    </button>
  );
}
