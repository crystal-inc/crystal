import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { BlogNews } from './blog-news';
import { HeroPreview } from './hero-preview';
import { AppleMark, GitHubMark } from './brand-marks';
import { DownloadLink } from './download-link';
import { TitleWords } from './title-words';
import { OutboundLink } from './outbound-link';

export function Hero({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.framer.hero;

  return (
    <section className='hero' data-section='hero'>
      <div className='hero-copy text-ink' data-hero-copy>
        <div className='hero-copy-grid'>
          <h1 className='hero-title'>
            <TitleWords className='hero-title-word'>{copy.title}</TitleWords>
          </h1>
          <p className='hero-description'>{copy.description}</p>
          <div className='hero-actions' data-hero-actions>
            <DownloadLink
              className='hero-primary hero-action inline-flex items-center justify-center rounded-full font-medium text-white'
              placement='hero'
            >
              <AppleMark className='action-mark' />
              {copy.primaryAction}
            </DownloadLink>
            <OutboundLink
              className='hero-secondary hero-action inline-flex items-center justify-center rounded-full font-medium text-ink'
              href={landingCopy.sourceHref}
              placement='hero'
            >
              <GitHubMark className='action-mark' />
              {copy.secondaryAction}
            </OutboundLink>
          </div>
          <BlogNews className='hero-news' locale={locale} />
        </div>
      </div>
      <HeroPreview locale={locale} />
    </section>
  );
}
