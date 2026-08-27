import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalMark } from './crystal-mark';
import styles from './footer.module.css';

export function Footer(): JSX.Element {
  return (
    <footer aria-label={landingCopy.brandName} className={styles.footer}>
      <a className={styles.brand} href='#main-content'>
        <CrystalMark className={styles.mark} solid />
        <span>{landingCopy.brandName}</span>
      </a>
      <div className={styles.groups}>
        {landingCopy.framer.footer.groups.map((group, groupIndex) => (
          <nav
            aria-label={`${landingCopy.navigationLabel} ${groupIndex + 1}`}
            key={group[0]}
          >
            {group.map((label) => (
              <a href='#main-content' key={label}>
                {label}
              </a>
            ))}
          </nav>
        ))}
      </div>
    </footer>
  );
}
