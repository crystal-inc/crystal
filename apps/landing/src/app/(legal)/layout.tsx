import Link from 'next/link';
import type { ReactNode } from 'react';
import { CrystalMark } from '../../components/crystal-mark';
import styles from './legal-document.module.css';

export default function LegalLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <Link aria-label="Crystal home" className={styles.homeLink} href="/">
          <CrystalMark className={styles.mark} solid />
          <span>Crystal</span>
        </Link>
      </header>

      <main className={styles.main}>
        <article className={styles.document}>{children}</article>
      </main>
    </div>
  );
}
