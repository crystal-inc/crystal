import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { mailtoHref } from '../lib/mailto';
import { XMark } from './brand-marks';
import { ContactMessage } from './contact-message';
import { SkyPage } from './sky-page';
import { OutboundLink } from './outbound-link';

/**
 * Contact, a sky page as pricing is: the title, then a new message to the
 * team where pricing has its chat, the team's address and X as pills under
 * it, and the ways to help and bug reports last.
 */
export function ContactPage({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.contact;

  return (
    <SkyPage className='contact-intro' labelledBy='contact-heading'>
      <header className='contact-heading section-intro'>
        <h1 id='contact-heading'>{copy.heading}</h1> <p>{copy.headingLead}</p>
      </header>
      <ContactMessage />
      <ul aria-label={copy.channelsLabel} className='contact-channels'>
        <li>
          <a
            className='hero-secondary contact-pill inline-flex items-center justify-center rounded-full font-medium text-ink'
            href={mailtoHref(copy.message.to)}
          >
            {copy.message.to}
          </a>
        </li>
        <li>
          <OutboundLink
            aria-label={copy.xLabel}
            className='hero-secondary contact-pill inline-flex items-center justify-center rounded-full font-medium text-ink'
            href={landingCopy.xHref}
            placement='contact'
          >
            <XMark className='action-mark' />
            {landingCopy.xHandle}
          </OutboundLink>
        </li>
      </ul>
      <p className='contact-ways'>
        <span>
          {copy.support.label}{' '}
          <a href={mailtoHref(copy.support.address)}>{copy.support.address}</a>
        </span>
        <span>
          {copy.bug.label}{' '}
          <OutboundLink href={copy.bug.href} placement='contact'>
            {copy.bug.action}
          </OutboundLink>
        </span>
      </p>
    </SkyPage>
  );
}
