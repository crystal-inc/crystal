import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { ArtifactGallery } from './artifact-gallery';
import { ClosingComposer } from './closing-composer';
import { Footer } from './footer';
import { Hero } from './hero';
import styles from './landing-page.module.css';
import { Navigation } from './navigation';
import { PlatformGrid } from './platform-grid';
import { ProductTheater } from './product-theater';
import { ProofChapter } from './proof-chapter';
import { TrustBand } from './trust-band';
import { WorkflowSection } from './workflow-section';

export function LandingPage(): JSX.Element {
  return (
    <div className={styles.page}>
      <Navigation />
      <main id='main-content'>
        <Hero />
        <ProductTheater />
        <TrustBand />
        <WorkflowSection />
        <PlatformGrid />
        <ArtifactGallery />
        <section
          className={styles.proofSection}
          data-section='proof'
          id='proof'
        >
          <div data-motion-surface>
            {landingCopy.framer.proof.chapters.map((chapter, index) => (
              <ProofChapter index={index} key={chapter.title} />
            ))}
          </div>
        </section>
        <ClosingComposer />
      </main>
      <Footer />
    </div>
  );
}
