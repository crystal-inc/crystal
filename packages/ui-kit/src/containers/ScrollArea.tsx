import { type CSSProperties, type ReactNode, type Ref } from 'react';
import { cn } from '../utils/cn';

interface ScrollAreaProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<HTMLDivElement>;
  orientation?: 'vertical' | 'horizontal' | 'both';
}

const OVERFLOW: Record<NonNullable<ScrollAreaProps['orientation']>, string> = {
  vertical: 'overflow-y-auto overflow-x-hidden',
  horizontal: 'overflow-x-auto overflow-y-hidden',
  both: 'overflow-auto',
};

const SCROLLBAR_CLASSES = [
  '[scrollbar-width:thin]',
  '[scrollbar-color:color-mix(in_srgb,var(--foreground)_18%,transparent)_transparent]',
  '[&::-webkit-scrollbar]:w-[6px]',
  '[&::-webkit-scrollbar]:h-[6px]',
  '[&::-webkit-scrollbar-track]:bg-transparent',
  '[&::-webkit-scrollbar-thumb]:rounded-full',
  '[&::-webkit-scrollbar-thumb]:bg-[color-mix(in_srgb,var(--foreground)_18%,transparent)]',
  '[&::-webkit-scrollbar-thumb]:transition-colors',
  'hover:[&::-webkit-scrollbar-thumb]:bg-[color-mix(in_srgb,var(--foreground)_32%,transparent)]',
  '[&::-webkit-scrollbar-thumb:active]:bg-[color-mix(in_srgb,var(--foreground)_45%,transparent)]',
  '[&::-webkit-scrollbar-corner]:bg-transparent',
].join(' ');

/** Scrollable container with a thin, theme-aware custom scrollbar. */
export function ScrollArea({
  children,
  className,
  style,
  ref,
  orientation = 'vertical',
}: ScrollAreaProps) {
  return (
    <div
      ref={ref}
      className={cn(OVERFLOW[orientation], SCROLLBAR_CLASSES, className)}
      style={style}
    >
      {children}
    </div>
  );
}
