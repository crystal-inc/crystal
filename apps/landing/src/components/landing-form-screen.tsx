import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { CrystalMark } from './crystal-mark';
import styles from './waitlist-screen.module.css';

export function LandingFormScreen({
  label,
  visual,
  children,
}: {
  label: string;
  visual?: ReactNode;
  children: ReactNode;
}): JSX.Element {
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
        <Link href='/' aria-label='Crystal home' className={styles.brand}>
          <CrystalMark solid className={styles.brandMark} />
        </Link>
        {visual ? (
          <div className={styles.visualCopy}>
            <p>{visual}</p>
          </div>
        ) : null}
      </section>
      <section className={styles.content} aria-label={label}>
        <Link href='/' className={styles.back}>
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
          Go back
        </Link>
        <div className={styles.formArea}>{children}</div>
        <footer className={styles.footer}>
          <span>© {new Date().getFullYear()} Crystal</span>
          <nav aria-label='Legal'>
            <Link href='/terms'>Terms</Link>
            <Link href='/privacy'>Privacy</Link>
          </nav>
        </footer>
      </section>
    </main>
  );
}
