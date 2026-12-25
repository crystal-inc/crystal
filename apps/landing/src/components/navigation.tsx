import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import { LocaleLink } from '../i18n/locale-link';
import type { Locale } from '../i18n/locales';
import { CrystalMark } from './crystal-mark';
import { AppleMark, GitHubMark } from './brand-marks';
import { DownloadLink } from './download-link';
import { NavLinks } from './nav-links';
import { NavMenu } from './nav-menu';
import { SiteHeader } from './site-header';
import { OutboundLink } from './outbound-link';

/** The page's header, which stays at the top while the page scrolls under it. */
export function Navigation({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  return (
    <>
      <a
        className='fixed top-2.5 left-3 z-[100] opacity-0 pointer-events-none rounded-lg border border-black/10 bg-white px-3.5 py-2.5 text-sm font-medium no-underline focus-visible:pointer-events-auto focus-visible:opacity-100'
        href='#main-content'
      >
        {landingCopy.skipLink}
      </a>
      <SiteHeader>
        <nav
          aria-label={landingCopy.navigationLabel}
          className='landing-container landing-navigation'
        >
          <div className='nav-bar'>
            <LocaleLink
              aria-label={landingCopy.brandName}
              className='nav-brand'
              href='/'
            >
              <CrystalMark className='size-7 flex-none' shaded />
            </LocaleLink>
            <NavLinks />
            <div className='nav-actions'>
              <OutboundLink
                className='hero-secondary nav-action inline-flex items-center justify-center rounded-full font-medium text-ink'
                href={landingCopy.sourceHref}
                placement='navigation'
              >
                <GitHubMark className='action-mark' />
                {landingCopy.sourceAction}
              </OutboundLink>
              <DownloadLink
                className='hero-primary nav-action inline-flex cursor-pointer items-center justify-center rounded-full font-medium text-white'
                placement='navigation'
              >
                <AppleMark className='action-mark' />
                {landingCopy.navigationAction}
              </DownloadLink>
              <NavMenu />
            </div>
          </div>
        </nav>
      </SiteHeader>
    </>
  );
}
