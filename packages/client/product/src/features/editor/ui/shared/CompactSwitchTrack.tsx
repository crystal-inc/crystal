import type { ReactNode } from 'react';
import './compactSwitchTrack.css';

export function CompactSwitchTrack({
  position,
  variant = 'toggle',
  icon,
}: {
  position: 'left' | 'right';
  variant?: 'toggle' | 'choice';
  icon: ReactNode;
}) {
  return (
    <span
      data-position={position}
      data-variant={variant}
      className='compact-switch-track relative inline-flex shrink-0 items-center rounded-full transition-colors'
    >
      <span
        aria-hidden='true'
        className='compact-switch-thumb pointer-events-none absolute left-0.5 flex items-center justify-center rounded-full shadow-[0_1px_2px_rgb(0_0_0/0.2)] transition-transform motion-reduce:transition-none'
      >
        {icon}
      </span>
    </span>
  );
}
