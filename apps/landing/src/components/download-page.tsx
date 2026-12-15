import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import { LocaleLink } from '../i18n/locale-link';
import type { Locale } from '../i18n/locales';
import { DownloadDock } from './download-dock';
import { MacDownloadOptions } from './mac-download-options';
import { SkyPage } from './sky-page';

/**
 * /download, a sky page as pricing and contact are: the title, a Mac's Dock
 * with Crystal in it, the installer for this Mac (the other under it), the
 * release's version, and a word for Windows and for feedback.
 */
export function DownloadPage({
  locale,
  release,
}: {
  locale: Locale;
  release?: {
    readonly version: string;
    readonly appleSilicon: string;
    readonly intel: string;
  };
}): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.download;

  return (
    <SkyPage className='download-page' labelledBy='download-page-heading'>
      <div className='download-page-body'>
        <header className='section-intro'>
          <h1 id='download-page-heading'>{copy.heading}</h1>{' '}
          <p>{copy.headingLead}</p>
        </header>
        <p className='hero-description'>{copy.lead}</p>
      </div>
      <DownloadDock>
        <div className='download-page-body'>
          <MacDownloadOptions
            appleSilicon={release?.appleSilicon}
            intel={release?.intel}
          />
          <p className='download-page-notes'>
            {release ? (
              <span>
                {copy.version} {release.version}
              </span>
            ) : null}
            <span>{landingCopy.downloadSection.windowsNote}</span>
            <span>
              {copy.feedback}{' '}
              <LocaleLink href='/contact'>{copy.feedbackAction}</LocaleLink>
            </span>
          </p>
        </div>
      </DownloadDock>
    </SkyPage>
  );
}
