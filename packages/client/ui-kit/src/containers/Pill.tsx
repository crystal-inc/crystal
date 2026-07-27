import { type JSX } from 'react';
import { cn } from '../utils/cn';
import { Glass } from './Glass';

type NativeGlassMarker = 'bar' | 'selection' | 'auxiliary' | 'content';

interface PillProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  nativeGlass?: NativeGlassMarker;
}

/** Rounded pill container with glass morphism background. */
export function Pill({ children, className, style, nativeGlass }: PillProps): JSX.Element {
  return (
    <Glass style={style} nativeGlass={nativeGlass}>
      <div className={cn('flex items-center rounded-full p-1', className)}>
        {children}
      </div>
    </Glass>
  );
}
