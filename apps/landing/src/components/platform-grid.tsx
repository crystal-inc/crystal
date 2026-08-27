import Image from 'next/image';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { platformVisuals } from '../content/landing-visuals';
import styles from './platform-grid.module.css';

const visualIndexByTile = [
  0,
  1,
  2,
  undefined,
  undefined,
  undefined,
  3,
  4,
  undefined,
  undefined,
] as const;

export function PlatformGrid(): JSX.Element {
  return (
    <section className={styles.section} data-section="platform" id="platform">
      <div className={styles.heading} data-motion-surface>
        <h2>{landingCopy.framer.platform.title}</h2>
      </div>
      <div className={styles.grid}>
        {landingCopy.framer.platform.tiles.map((label, index) => {
          const visualIndex = visualIndexByTile[index];
          const visual =
            visualIndex === undefined ? undefined : platformVisuals[visualIndex];

          return (
            <article className={styles.tile} data-platform-tile key={label}>
              <h3>{label}</h3>
              {visual ? (
                <div className={styles.crop} data-product-crop>
                  <Image
                    alt={label}
                    fill
                    sizes="(max-width: 900px) 100vw, 58vw"
                    src={visual.src}
                    style={{
                      objectPosition: visual.position,
                      transform: `scale(${visual.scale})`,
                    }}
                  />
                </div>
              ) : (
                <div
                  aria-hidden="true"
                  className={styles.abstract}
                  data-abstract-graphic
                >
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
