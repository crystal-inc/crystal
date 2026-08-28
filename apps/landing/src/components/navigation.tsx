import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalMark } from './crystal-mark';
import styles from './navigation.module.css';

export function Navigation(): JSX.Element {
  return (
    <>
      <a className={styles.skipLink} href="#main-content">
        {landingCopy.skipLink}
      </a>
      <nav aria-label={landingCopy.navigationLabel} className={styles.navigation}>
        <div className={styles.inner} data-load-motion="navigation">
          <a
            aria-label={landingCopy.brandName}
            className={styles.brand}
            href="#main-content"
          >
            <CrystalMark className={styles.mark} solid />
          </a>
          <div className={styles.actions}>
            <a className={styles.secondary} href="#proof">
              {landingCopy.framer.navigation.secondary}
            </a>
            <a className={styles.primary} href="#closing">
              {landingCopy.framer.navigation.action}
            </a>
          </div>
        </div>
      </nav>
    </>
  );
}
