import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { ArtifactGallery } from './artifact-gallery';
import { ClosingField } from './closing-field';
import { EditorialStatement } from './editorial-statement';
import { FeatureChapter } from './feature-chapter';
import { Hero } from './hero';
import styles from './landing-page.module.css';
import { Navigation } from './navigation';
import { PlatformGrid } from './platform-grid';
import { ProductTheater } from './product-theater';
import { ProofChapter } from './proof-chapter';
import proofStyles from './proof-chapters.module.css';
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
        <ArtifactGallery />
        <section
          className={proofStyles.section}
          data-section="proof"
          id="proof"
        >
          {landingCopy.framer.proof.chapters.map((chapter, index) => (
            <ProofChapter index={index} key={chapter.title} />
          ))}
        </section>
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
