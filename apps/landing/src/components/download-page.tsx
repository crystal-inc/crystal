import type { JSX, ReactNode } from 'react';
import { getCopy } from '../content/i18n';
import { format } from '../content/i18n/copy-type';
import { LocaleLink } from '../i18n/locale-link';
import type { Locale } from '../i18n/locales';
import type { WaitlistSystem } from '../lib/visitor-client';
import { DownloadDock } from './download-dock';
import { MacDownloadLink } from './mac-download-link';
import { MacDownloadOptions } from './mac-download-options';
import { SkyPage } from './sky-page';
import { WaitlistForm } from './waitlist-form';
import { WaitlistLink } from './waitlist-link';

/**
 * /download, a sky page as pricing and contact are: the title, a Mac's Dock
 * with Crystal in it, the visitor's one action and a line of notes. Its two
 * views (MacDownloadPage, WaitlistPage) give it their words and their action.
 */
function DownloadScreen({
  title,
  titleLead,
  lead,
  action,
  notes,
}: {
  title: string;
  titleLead: string;
  lead: string;
  action: ReactNode;
  /** Spans, set as one line with a dot between them. */
  notes: ReactNode;
}): JSX.Element {
  return (
    <SkyPage className='download-page' labelledBy='download-page-heading'>
      <div className='download-page-body'>
        <header className='section-intro'>
          <h1 id='download-page-heading'>{title}</h1> <p>{titleLead}</p>
        </header>
        <p className='hero-description'>{lead}</p>
      </div>
      <DownloadDock>
        <div className='download-page-body'>
          {action}
          <p className='download-page-notes'>{notes}</p>
        </div>
      </DownloadDock>
    </SkyPage>
  );
}

/** The installer for this Mac (the other under it) and the release's version. */
export function MacDownloadPage({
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
  const copy = getCopy(locale).download;
  return (
    <DownloadScreen
      action={
        <MacDownloadOptions
          appleSilicon={release?.appleSilicon}
          intel={release?.intel}
        />
      }
      lead={copy.lead}
      notes={
        <>
          {release ? (
            <span>
              {copy.version} {release.version}
            </span>
          ) : null}
          <span>
            <WaitlistLink placement='download-page' />
          </span>
          <span>
            {copy.feedback}{' '}
            <LocaleLink href='/contact'>{copy.feedbackAction}</LocaleLink>
          </span>
        </>
      }
      title={copy.heading}
      titleLead={copy.headingLead}
    />
  );
}

const SYSTEM_NAMES: Readonly<Record<WaitlistSystem, string>> = {
  windows: 'Windows',
  linux: 'Linux',
};

/** The waitlist for the visitor's system, or for both when it is neither. */
export function WaitlistPage({
  locale,
  system,
}: {
  locale: Locale;
  system?: WaitlistSystem;
}): JSX.Element {
  const copy = getCopy(locale).waitlist;
  return (
    <DownloadScreen
      action={<WaitlistForm />}
      lead={copy.lead}
      notes={
        <span>
          {copy.macLead} <MacDownloadLink />
        </span>
      }
      title={format(copy.title, {
        system: system ? SYSTEM_NAMES[system] : copy.anySystem,
      })}
      titleLead={copy.titleLead}
    />
  );
}
