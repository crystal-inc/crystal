import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './landing-page.module.css';

export function Hero(): JSX.Element {
  return (
    <section className={styles.hero} data-section="hero">
      <div className={styles.heroInner}>
        <p className={styles.heroEyebrow}>{landingCopy.heroEyebrow}</p>
        <h1 className={styles.heroHeadline}>{landingCopy.hero}</h1>
        <p className={styles.heroSupport}>{landingCopy.heroSupport}</p>
        <div className={styles.heroActions}>
          <a className={styles.primaryAction} href="#closing-field">
            {landingCopy.heroPrimary}
          </a>
          <a className={styles.secondaryAction} href="#product-proof">
            {landingCopy.heroSecondary}
            <span aria-hidden="true">↘</span>
          </a>
        </div>
      </div>
    </section>
  );
}
