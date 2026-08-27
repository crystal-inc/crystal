import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { ClosingField } from './closing-field';
import { EditorialStatement } from './editorial-statement';
import { FeatureChapter } from './feature-chapter';
import { Hero } from './hero';
import styles from './landing-page.module.css';
import { Navigation } from './navigation';
import { PlatformGrid } from './platform-grid';
import { ProductTheater } from './product-theater';
import { TrustBand } from './trust-band';
import { WorkflowSection } from './workflow-section';

export function LandingPage(): JSX.Element {
  return (
    <div className={styles.page}>
      <Navigation />
      <main id="main-content">
        <Hero />
        <ProductTheater />
        <TrustBand />
        <WorkflowSection />
        <PlatformGrid />
        <EditorialStatement />
        <section
          className={styles.featureChapters}
          data-section="feature-chapters"
          id="feature-chapters"
        >
          <div className={styles.featureHeading}>
            <p>{landingCopy.featureEyebrow}</p>
            <h2>{landingCopy.featureHeading}</h2>
          </div>
          <div className={styles.featureGrid}>
            <FeatureChapter index={0} />
            <FeatureChapter index={1} />
            <FeatureChapter index={2} />
          </div>
        </section>
        <ClosingField />
      </main>
    </div>
  );
}
