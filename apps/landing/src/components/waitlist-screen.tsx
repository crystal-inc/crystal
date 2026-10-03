import Link from 'next/link';
import type { JSX } from 'react';
import { CrystalMark } from './crystal-mark';
import { WaitlistForm } from './waitlist-form';
import styles from './waitlist-screen.module.css';

export function WaitlistScreen(): JSX.Element {
  return (
    <main className={styles.screen} id='main-content'>
      <section className={styles.visual} aria-label='Crystal'>
        <Link href='/' aria-label='Crystal home' className={styles.brand}>
          <CrystalMark solid className={styles.brandMark} />
        </Link>
        <div className={styles.visualCopy}>
          <p>
            Make room for
            <br />
            your next idea.
          </p>
        </div>
      </section>
      <section className={styles.content} aria-label='Early access'>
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
        <div className={styles.formArea}>
          <WaitlistForm />
        </div>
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
