import { LocaleLink } from '../i18n/locale-link';
import type { JSX } from 'react';
import { DownloadLink } from './download-link';

/**
 * One header link by its destination: the download counts its clicks, the
 * site's own pages go through the router, mail and other sites do not.
 */
export function NavAnchor({
  className,
  href,
  label,
  onNavigate,
}: {
  className?: string;
  href: string;
  label: string;
  onNavigate?: () => void;
}): JSX.Element {
  if (href === '/download')
    return (
      <DownloadLink className={className} placement='navigation'>
        {label}
      </DownloadLink>
    );
  if (href.startsWith('/'))
    return (
      <LocaleLink className={className} href={href} onClick={onNavigate}>
        {label}
      </LocaleLink>
    );
  const external = href.startsWith('http');
  return (
    <a
      className={className}
      href={href}
      onClick={onNavigate}
      rel={external ? 'noreferrer' : undefined}
      target={external ? '_blank' : undefined}
    >
      {label}
    </a>
  );
}
