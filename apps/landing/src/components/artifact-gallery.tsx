import Image from 'next/image';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { galleryVisuals } from '../content/landing-visuals';
import styles from './artifact-gallery.module.css';
import { CrystalMark } from './crystal-mark';

export function ArtifactGallery(): JSX.Element {
  return (
    <section className={styles.section} data-section="gallery" id="gallery">
      <header className={styles.heading} data-motion-surface>
        <h2>{landingCopy.framer.gallery.title}</h2>
        <a href="#closing">{landingCopy.framer.gallery.action}</a>
      </header>
      <div className={styles.mosaic} data-motion-surface>
        {galleryVisuals.map((visual, index) => {
          const label = landingCopy.framer.gallery.tiles[index];

          return (
            <figure className={styles[visual.span]} data-gallery-tile key={label}>
              {visual.kind === 'product' ? (
                <Image
                  alt={label}
                  fill
                  sizes="(max-width: 700px) 100vw, 60vw"
                  src={visual.src}
                  style={{ objectPosition: visual.position }}
                />
              ) : (
                <div aria-hidden="true" className={styles[visual.motif]}>
                  <CrystalMark />
                </div>
              )}
              <figcaption>{label}</figcaption>
            </figure>
          );
        })}
      </div>
    </section>
  );
}
