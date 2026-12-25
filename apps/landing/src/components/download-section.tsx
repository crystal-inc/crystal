import type { CSSProperties, JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { AppleMark } from './brand-marks';
import { DownloadLink } from './download-link';
import { WaitlistLink } from './waitlist-link';

/**
 * The pills around the download, as rows of keys: each number is a pill's
 * width in key units. Every row is the same run of widths, started further
 * along, so the field reads as a keyboard rather than a pattern. The middle
 * row's middle pill is the download itself; the rest are its ghosts.
 */
const WIDTHS = [1, 1.5, 1, 1, 1.5, 1, 2, 1, 1.5, 1, 1, 1.5, 1] as const;
const ROW_COUNT = 7;
const LIVE_ROW = Math.floor(ROW_COUNT / 2);
const LIVE_KEY = Math.floor(WIDTHS.length / 2);
const LIVE_WIDTH = 2.5;
const ROWS = Array.from({ length: ROW_COUNT }, (_, row) =>
  WIDTHS.map((_, key) =>
    row === LIVE_ROW && key === LIVE_KEY
      ? LIVE_WIDTH
      : WIDTHS[(key + row * 3) % WIDTHS.length],
  ),
);
/** Half the difference between the widths after and before the download. */
const sum = (widths: readonly number[]) => widths.reduce((a, b) => a + b, 0);
const LIVE_SHIFT =
  (sum(ROWS[LIVE_ROW].slice(LIVE_KEY + 1)) -
    sum(ROWS[LIVE_ROW].slice(0, LIVE_KEY))) /
  2;

/** The beta's download among its ghosts, with the waitlist for Windows. */
export function DownloadSection({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.downloadSection;

  return (
    <section
      aria-labelledby='download-heading'
      className='download-section landing-section'
      data-section='download'
      id='download'
    >
      <header className='download-intro section-intro'>
        <h2 id='download-heading'>{copy.title}</h2> <p>{copy.lead}</p>
      </header>
      <div className='download-keys'>
        {ROWS.map((row, rowIndex) => (
          <div
            className='download-keys-row'
            key={rowIndex}
            style={
              rowIndex === LIVE_ROW
                ? ({ '--row-shift': LIVE_SHIFT } as CSSProperties)
                : undefined
            }
          >
            {row.map((width, keyIndex) => {
              const style = { '--key-width': width } as CSSProperties;
              return rowIndex === LIVE_ROW && keyIndex === LIVE_KEY ? (
                <DownloadLink
                  className='download-key is-live hero-primary'
                  key={keyIndex}
                  placement='download-section'
                  style={style}
                >
                  <AppleMark className='action-mark' />
                  {copy.action}
                </DownloadLink>
              ) : (
                <span
                  aria-hidden='true'
                  className='download-key'
                  key={keyIndex}
                  style={style}
                >
                  {(rowIndex + keyIndex) % 3 === 0 ? (
                    <AppleMark className='download-key-mark' />
                  ) : null}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p className='download-note'>
        <WaitlistLink placement='download-section' />
      </p>
    </section>
  );
}
