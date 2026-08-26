import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalLens } from './crystal-lens';
import { CrystalMark } from './crystal-mark';
import styles from './landing-page.module.css';

const heroWords = landingCopy.hero.split(' ');
const heroLines = [
  heroWords.slice(0, 2).join(' '),
  heroWords.slice(2).join(' '),
];

export function Hero(): JSX.Element {
  return (
    <section className={styles.hero} data-section="hero">
      <h1 aria-label={landingCopy.hero} className={styles.heroHeadline}>
        <span aria-hidden="true">{heroLines[0]}</span>{' '}
        <span aria-hidden="true">{heroLines[1]}</span>
      </h1>{' '}
      <p className={styles.heroSupport}>{landingCopy.heroSupport}</p>{' '}
      <CrystalLens className={styles.crystalLens} />
      <div aria-hidden="true" className={styles.productFragment}>
        <div className={styles.fragmentBar}>
          <CrystalMark className={styles.fragmentMark} />
          <span>{landingCopy.demoLabel}</span>
        </div>
        <div className={styles.fragmentCanvas}>
          <span />
          <span />
          <span />
        </div>
      </div>
    </section>
  );
}
