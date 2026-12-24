import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { AppleMark, GitHubMark } from './brand-marks';
import { DownloadLink } from './download-link';
import { SkyPage } from './sky-page';
import { OutboundLink } from './outbound-link';

/** Pricing: the statement centred as the landing's hero, over the sky. */
export function PricingPage({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.pricing;

  return (
    <SkyPage className='pricing-intro' labelledBy='pricing-heading'>
      <header className='pricing-heading section-intro'>
        <h1 id='pricing-heading'>{copy.heading}</h1> <p>{copy.headingLead}</p>
      </header>
      {/* A short chat: the reader asks on the right, Crystal answers
          on the left. */}
      <p className='pricing-chat'>
        <span className='pricing-bubble is-question'>{copy.question}</span>{' '}
        <span className='pricing-bubble is-answer'>{copy.title}</span>
      </p>
      <p className='hero-description'>{copy.lead}</p>
      <div className='hero-actions'>
        <OutboundLink
          className='hero-primary hero-action inline-flex items-center justify-center rounded-full font-medium text-white'
          href={landingCopy.sourceHref}
          placement='pricing'
        >
          <GitHubMark className='action-mark' />
          {copy.sourceAction}
        </OutboundLink>
        <DownloadLink
          className='hero-secondary hero-action inline-flex items-center justify-center rounded-full font-medium text-ink'
          placement='pricing'
        >
          <AppleMark className='action-mark' />
          {copy.downloadAction}
        </DownloadLink>
      </div>
    </SkyPage>
  );
}
