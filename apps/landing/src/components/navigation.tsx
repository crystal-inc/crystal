import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalMark } from './crystal-mark';
import { WaitlistTrigger } from './waitlist';

export function Navigation(): JSX.Element {
  return (
    <>
      <a
        className='fixed top-2.5 left-3 z-[100] -translate-y-[160%] rounded-lg border border-black/10 bg-white px-3.5 py-2.5 text-sm font-medium no-underline transition-transform focus-visible:translate-y-0 motion-reduce:transition-none'
        href='#main-content'
        data-tour-chrome
      >
        {landingCopy.skipLink}
      </a>
      <nav
        aria-label={landingCopy.navigationLabel}
        className='landing-container landing-navigation relative z-40'
        data-tour-chrome
      >
        <div className='flex items-center justify-between'>
          <a
            aria-label={landingCopy.brandName}
            className='inline-flex min-h-11 items-center text-ink no-underline'
            href='#main-content'
          >
            <CrystalMark className='size-6 flex-none' solid />
          </a>
          <WaitlistTrigger
            className='landing-button cursor-pointer rounded-full bg-ink font-medium text-white transition-colors hover:bg-black'
            placement='navigation'
          >
            {landingCopy.framer.navigation.action}
          </WaitlistTrigger>
        </div>
      </nav>
    </>
  );
}
