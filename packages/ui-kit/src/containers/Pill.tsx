import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Container } from './Container';

interface PillProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export function Pill({ children, className, style }: PillProps): JSX.Element {
  return (
    <Container className={cn('flex items-center rounded-full p-1', className)} style={style}>
      {children}
    </Container>
  );
}
