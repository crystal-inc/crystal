import { Fragment } from 'react';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalMark } from './crystal-mark';
import styles from './landing-page.module.css';

const navigationLinks = [
  { href: '#product-proof', label: landingCopy.navA },
  { href: '#editorial-statement', label: landingCopy.navB },
  { href: '#feature-chapters', label: landingCopy.navC },
];

export function Navigation(): JSX.Element {
  return (
    <nav aria-label={landingCopy.navigationLabel} className={styles.navigation}>
      <div className={styles.navigationInner}>
        <div className={styles.navigationBrand}>
          <CrystalMark className={styles.navigationMark} solid />
          <span>{landingCopy.brandName}</span>
        </div>
        <div className={styles.navigationLinks}>
          {navigationLinks.map((link) => (
            <Fragment key={link.href}>
              <a href={link.href}>{link.label}</a>
            </Fragment>
          ))}
        </div>
        <a className={styles.navigationAction} href="#closing-field">
          {landingCopy.action}
        </a>
      </div>
    </nav>
  );
}
