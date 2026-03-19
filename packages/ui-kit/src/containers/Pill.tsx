import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Container } from './Container';

interface PillProps {
  children: React.ReactNode;
  className?: string;
}

export function Pill({ children, className }: PillProps): JSX.Element {
  return (
    <Container className={cn('flex items-center rounded-full p-1', className)}>
      {children}
    </Container>
  );
}
