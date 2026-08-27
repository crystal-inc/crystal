import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { CrystalLens, type CrystalLensState } from './crystal-lens';
import styles from './landing-page.module.css';
import { ProductDemo } from './product-demo';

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
      <div className={styles.heroHeadlineStage}>
        <h1 aria-label={landingCopy.hero} className={styles.heroHeadline}>
          <span aria-hidden="true">{heroLines[0]}</span>{' '}
          <span aria-hidden="true">{heroLines[1]}</span>
        </h1>{' '}
        <CrystalLens
          className={styles.crystalLens}
          displacementText={heroLines}
          state={agentState}
        />
      </div>{' '}
      <p className={styles.heroSupport} data-text-contrast="aa">
        {landingCopy.heroSupport}
      </p>{' '}
      <div className={styles.heroDemo}>
        <ProductDemo compact focus="agent" />
      </div>
    </section>
  );
}
