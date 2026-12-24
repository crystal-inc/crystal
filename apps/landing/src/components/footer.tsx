import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import { LocaleLink } from '../i18n/locale-link';
import type { Locale } from '../i18n/locales';
import { CrystalMark } from './crystal-mark';
import { DownloadLink } from './download-link';
import { LocaleSwitcher } from './locale-switcher';
import { OutboundLink } from './outbound-link';

type FooterLink = {
  readonly label: string;
  readonly href: string;
  readonly external?: boolean;
};

/**
 * The page's close: the site's links in columns, then the mark and the
 * language and the copyright along the foot, over a faint rise of the
 * brand's blue.
 */
export function Footer({ locale }: { locale: Locale }): JSX.Element {
  const { footer, common } = getCopy(locale);

  return (
    <footer className='landing-footer'>
      <div className='footer-inner'>
        <nav aria-label={common.footerLabel} className='footer-columns'>
          {footer.columns.map((column) => (
            <div className='footer-column' key={column.title}>
              <p className='footer-column-title'>{column.title}</p>
              <ul>
                {column.links.map((link: FooterLink) => (
                  <li key={link.href}>
                    <FooterAnchor link={link} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className='footer-foot'>
          <LocaleLink aria-label={common.home} className='footer-logo' href='/'>
            <CrystalMark shaded />
          </LocaleLink>
          <div className='footer-end'>
            <LocaleSwitcher />
            <p className='footer-copyright'>
              © {new Date().getFullYear()} {footer.copyright}
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}

function FooterAnchor({ link }: { link: FooterLink }): JSX.Element {
  if (link.href === '/download') {
    return <DownloadLink placement='footer'>{link.label}</DownloadLink>;
  }
  if (link.external) {
    return (
      <OutboundLink href={link.href} placement='footer'>
        {link.label}
        <span aria-hidden='true' className='footer-external'>
          ↗
        </span>
      </OutboundLink>
    );
  }
  return (
    <LocaleLink href={link.href} prefetch={false}>
      {link.label}
    </LocaleLink>
  );
}
