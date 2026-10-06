import type { ReactNode } from 'react';

export function TitlebarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      onClick={onClick}
      className='flex size-7 items-center justify-center rounded-[9px] text-foreground-muted transition-[color,background-color] hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
    >
      {children}
    </button>
  );
}
