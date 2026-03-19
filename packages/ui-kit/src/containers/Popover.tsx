import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Container } from './Container';

interface PopoverProps {
  children: React.ReactNode;
  className?: string;
}

export function Popover({ children, className }: PopoverProps): JSX.Element {
  return (
    <Container
      className={cn('flex flex-col gap-0.5 rounded-3xl p-1.5', className)}
    >
      {children}
    </Container>
  );
}
