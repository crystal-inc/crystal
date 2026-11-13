import { UmamiAnalytics } from '../../components/umami-analytics';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CrystalMark } from '../../components/crystal-mark';
import { LegalBackButton } from '../../components/legal-back-button';
import styles from './legal-document.module.css';

export default function LegalLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <LegalBackButton className={styles.backButton} />
          <Link aria-label='Crystal home' className={styles.homeLink} href='/'>
            <CrystalMark className={styles.mark} solid />
          </Link>
        </div>
      </header>

      <main className={styles.main}>
        <article className={styles.document}>{children}</article>
      </main>
      <UmamiAnalytics />
    </div>
  );
}
