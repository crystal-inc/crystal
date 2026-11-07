import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { APP_SHELL_BAR_HEIGHT } from '../metrics';

interface AppShellTopBarProps extends ComponentPropsWithoutRef<'header'> {
  contentRef?: Ref<HTMLDivElement>;
  /**
   * The bar's own surface, painted between the drag region and its content.
   *
   * A SLOT rather than a background on the bar itself, because a bar whose
   * surface is not a plain rectangle — one that opens up under something, or
   * carries a texture — still needs its controls solid and on top of whatever
   * it opens onto.
   */
  backdrop?: ReactNode;
  /** Bar height in px. The shell's standard row by default; a screen whose
   *  bar is the window's whole top strip (the dashboard) states its taller
   *  height here rather than faking it with overflowing content. */
  height?: number;
}

export function AppShellTopBar({
  backdrop,
  contentRef,
  children,
  className,
  style,
  height = APP_SHELL_BAR_HEIGHT,
  ...props
}: AppShellTopBarProps) {
  return (
    <header
      data-native-window-titlebar
      className={cn(
        'relative flex shrink-0 items-center bg-app-shell pointer-events-auto',
        className,
      )}
      style={{
        ...style,
        gridColumn: 2,
        gridRow: 1,
        height,
      }}
      {...props}
    >
      <div
        aria-hidden='true'
        className='absolute inset-0'
        data-tauri-drag-region
      />
      {backdrop}
      <div
        ref={contentRef}
        className='window-drag-region-content relative flex h-full w-full items-center pointer-events-none'
      >
        {children}
      </div>
    </header>
  );
}
