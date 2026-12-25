import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CrystalMark } from '../../../components/crystal-mark';
import { LegalBackButton } from '../../../components/legal-back-button';
import { DEFAULT_LOCALE } from '../../../i18n/locales';
import { pageLocale, type LocaleParams } from '../../../i18n/params';
import styles from './legal-document.module.css';

/**
 * The legal documents, in English only: they are not translated without a
 * lawyer. Every language links to the English page (i18n/locales.ts
 * ENGLISH_ONLY_PATHS), so a prefixed one is a 404.
 */
export default async function LegalLayout({
  children,
  params,
}: Readonly<{ children: ReactNode }> & LocaleParams) {
  if ((await pageLocale(params)) !== DEFAULT_LOCALE) notFound();

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <LegalBackButton className={styles.backButton} />
          <Link aria-label='Crystal home' className={styles.homeLink} href='/'>
            <CrystalMark className={styles.mark} shaded />
          </Link>
        </div>
      </header>

      <main className={styles.main}>
        <article className={styles.document}>{children}</article>
      </main>
    </div>
  );
}
