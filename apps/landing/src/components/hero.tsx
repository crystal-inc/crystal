import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalLens, type CrystalLensState } from './crystal-lens';
import { CrystalMark } from './crystal-mark';
import styles from './landing-page.module.css';

const heroWords = landingCopy.hero.split(' ');
const heroLines = [
  heroWords.slice(0, 2).join(' '),
  heroWords.slice(2).join(' '),
];
const agentState: CrystalLensState = 'agent-active';

export function Hero(): JSX.Element {
  return (
    <section
      className={styles.hero}
      data-agent-state={agentState}
      data-section="hero"
    >
      <h1 aria-label={landingCopy.hero} className={styles.heroHeadline}>
        <span aria-hidden="true">{heroLines[0]}</span>{' '}
        <span aria-hidden="true">{heroLines[1]}</span>
      </h1>{' '}
      <p className={styles.heroSupport}>{landingCopy.heroSupport}</p>{' '}
      <CrystalLens className={styles.crystalLens} state={agentState} />
      <div aria-hidden="true" className={styles.productFragment}>
        <div className={styles.fragmentBar}>
          <CrystalMark className={styles.fragmentMark} />
          <span>{landingCopy.demoLabel}</span>
        </div>
        <div className={styles.fragmentCanvas}>
          <span />
          <span
            data-agent-state={agentState}
            data-fragment-cell="selected-agent"
          />
          <span />
        </div>
      </div>
    </section>
  );
}
