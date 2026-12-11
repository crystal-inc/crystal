import type { JSX, ReactNode } from 'react';
import { HeroStage } from './hero-stage';

/**
 * A page of one centred column, set as the landing's hero over the hero's
 * sky rising from the page's foot (pricing, contact). The column is the
 * page's own; this owns the frame and the sky.
 */
export function SkyPage({
  labelledBy,
  className,
  children,
}: {
  /** The id of the page's h1. */
  labelledBy: string;
  /** The column's own class, for its blocks' spacing. */
  className: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className='sky-page'>
      <div aria-hidden className='sky-page-sky'>
        <HeroStage />
      </div>
      <section aria-labelledby={labelledBy} className='hero-copy text-ink'>
        <div className={`hero-copy-grid sky-page-column ${className}`}>
          {children}
        </div>
      </section>
    </div>
  );
}
