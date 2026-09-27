import { useRef } from 'react';
import { Properties } from '../index';

const IOS_SMOOTHING = 60;

/** Corner-smoothing slider (0–100%) with an "iOS" marker at the 60% preset. */
export function SmoothingSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const setFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pct = Math.round(
      Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * 100,
    );
    onChange(pct);
  };

  return (
    <div className='px-1 pt-3'>
      <div className='mb-2 flex items-center justify-between'>
        <Properties.Label>Smoothing</Properties.Label>
        <span className='text-label tabular-nums text-foreground'>
          {value}%
        </span>
      </div>

      <div
        ref={trackRef}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) setFromClientX(e.clientX);
        }}
        className='relative flex h-4 cursor-pointer touch-none items-center'
      >
        <div className='h-1 w-full rounded-full bg-foreground/10' />
        <div
          className='absolute h-1 rounded-full bg-foreground/60'
          style={{ width: `${value}%` }}
        />
        <div
          className='pointer-events-none absolute h-2.5 w-px -translate-x-1/2 bg-foreground/25'
          style={{ left: `${IOS_SMOOTHING}%` }}
        />
        <div
          className='pointer-events-none absolute h-3 w-3 -translate-x-1/2 rounded-full bg-white shadow ring-1 ring-foreground/10'
          style={{ left: `${value}%` }}
        />
      </div>

      <div className='relative mt-1 h-3'>
        <span
          className='absolute -translate-x-1/2 text-caption font-medium text-foreground-muted'
          style={{ left: `${IOS_SMOOTHING}%` }}
        >
          iOS
        </span>
      </div>
    </div>
  );
}
