import type { JSX, ReactNode } from 'react';
import { getCopy } from '../content/i18n';
import { LocaleLink } from '../i18n/locale-link';
import type { Locale } from '../i18n/locales';
import { CrystalMark } from './crystal-mark';
import styles from './waitlist-screen.module.css';

export function LandingFormScreen({
  label,
  locale,
  visual,
  children,
}: {
  label: string;
  locale: Locale;
  visual?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const copy = getCopy(locale).common;
  return (
    <main
      className={
        visual ? styles.screen : `${styles.screen} ${styles.accessScreen}`
      }
      id='main-content'
    >
      <section
        className={visual ? styles.visual : styles.accessBrand}
        aria-label='Crystal'
      >
        <LocaleLink href='/' aria-label={copy.home} className={styles.brand}>
          <CrystalMark solid className={styles.brandMark} />
        </LocaleLink>
        {visual ? (
          <div className={styles.visualCopy}>
            <p>{visual}</p>
          </div>
        ) : null}
      </section>
      <section className={styles.content} aria-label={label}>
        <LocaleLink href='/' className={styles.back}>
          <svg
            aria-hidden='true'
            width='16'
            height='16'
            viewBox='0 0 24 24'
            fill='none'
          >
            <path
              d='M19 12H5m5-5-5 5 5 5'
              stroke='currentColor'
              strokeWidth='1.5'
              strokeLinecap='round'
              strokeLinejoin='round'
            />
          </svg>
          {copy.goBack}
        </LocaleLink>
        <div className={styles.formArea}>{children}</div>
        <footer className={styles.footer}>
          <span>© {new Date().getFullYear()} Crystal</span>
          <nav aria-label={copy.legalLabel}>
            <LocaleLink href='/terms'>{copy.terms}</LocaleLink>
            <LocaleLink href='/privacy'>{copy.privacy}</LocaleLink>
          </nav>
        </footer>
      </section>
    </main>
  );
}
