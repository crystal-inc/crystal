import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalMark } from './crystal-mark';
import styles from './navigation.module.css';

const navigationLinks = landingCopy.framer.navigation.links.map((label, index) => ({
  href: ['#workflow', '#platform', '#gallery', '#proof'][index],
  label,
}));

export function Navigation(): JSX.Element {
  return (
    <>
      <a className={styles.skipLink} href="#main-content">
        {landingCopy.skipLink}
      </a>
      <nav aria-label={landingCopy.navigationLabel} className={styles.navigation}>
        <div className={styles.inner} data-load-motion="navigation">
          <a className={styles.brand} href="#main-content">
            <CrystalMark className={styles.mark} solid />
            <span>{landingCopy.brandName}</span>
          </a>
          <div className={styles.links}>
            {navigationLinks.map((link) => (
              <a href={link.href} key={link.href}>
                {link.label}
              </a>
            ))}
          </div>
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
