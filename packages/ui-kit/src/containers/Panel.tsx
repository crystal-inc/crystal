import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Container } from './Container';

interface PanelProps {
  children: React.ReactNode;
  className?: string;
}

export function Panel({ children, className }: PanelProps): JSX.Element {
  return (
    <Container className={cn('rounded-xl p-4', className)}>
      {children}
    </Container>
  );
}
