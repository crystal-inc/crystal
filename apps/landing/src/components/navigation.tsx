import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalMark } from './crystal-mark';
import { WaitlistTrigger } from './waitlist';

export function Navigation(): JSX.Element {
  return (
    <>
      <a
        className="fixed top-2.5 left-3 z-[100] -translate-y-[160%] rounded-lg border border-black/10 bg-white px-3.5 py-2.5 text-sm font-medium no-underline transition-transform focus-visible:translate-y-0 motion-reduce:transition-none"
        href="#main-content"
      >
        {landingCopy.skipLink}
      </a>
      <nav
        aria-label={landingCopy.navigationLabel}
        className="absolute inset-x-(--panel-inline-inset) top-(--panel-inline-inset) z-40"
      >
        <div className="flex items-center justify-between">
          <a
            aria-label={landingCopy.brandName}
            className="inline-flex items-center text-ink no-underline"
            href="#main-content"
          >
            <CrystalMark className="size-[26px] flex-none" solid />
          </a>
          <WaitlistTrigger
            className="cursor-pointer rounded-full bg-ink px-5 py-[11px] text-sm font-medium tracking-tight text-white transition duration-150 ease-out hover:scale-[1.045] hover:bg-black active:scale-[0.96]"
            placement="navigation"
          >
            {landingCopy.framer.navigation.action}
          </WaitlistTrigger>
        </div>
      </nav>
    </>
  );
}
