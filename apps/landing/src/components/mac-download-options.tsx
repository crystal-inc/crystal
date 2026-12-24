'use client';

import { useMountEffect } from '@repo/shared/react';
import { useState, type MouseEvent } from 'react';
import { celebrateDownload } from './download-confetti';
import { useDownloadEvents } from './use-download-events';
import { format } from '../content/i18n/copy-type';
import { useCopy, useLocale } from '../i18n/locale-context';
import { localizePath } from '../i18n/locales';
import { isMac, processorFamily, type BrowserInfo } from '../lib/browser-info';
import { AppleMark } from './brand-marks';
import downloadStyles from './mac-download-options.module.css';

/** The landing's pills (globals.css): the one action dark, the rest white. */
const PRIMARY =
  'hero-primary hero-action inline-flex items-center justify-center rounded-full font-medium text-white';
const SECONDARY =
  'hero-secondary hero-action inline-flex items-center justify-center rounded-full font-medium text-ink';

type Chip = 'appleSilicon' | 'intel';
type Device = Chip | 'mac' | 'other';

async function detectDevice(browser: BrowserInfo): Promise<Device> {
  if (!isMac(browser)) return 'other';
  // Manual selection stays available when the browser withholds the chip.
  const family = await processorFamily(browser);
  if (family === 'arm') return 'appleSilicon';
  return family === 'x86' ? 'intel' : 'mac';
}

export function MacDownloadOptions({
  appleSilicon,
  intel,
}: {
  appleSilicon?: string;
  intel?: string;
}) {
  const copy = useCopy().macDownload;
  const locale = useLocale();
  const downloadFor = (chip: Chip) =>
    format(copy.downloadFor, { chip: copy[chip] });
  const recordClick = useDownloadEvents();
  const [device, setDevice] = useState<Device | null>(null);
  const hasInstallers = Boolean(appleSilicon && intel);
  useMountEffect(() => {
    if (!hasInstallers) return;
    let mounted = true;
    void detectDevice(navigator).then((result) => {
      if (mounted) setDevice(result);
    });
    return () => {
      mounted = false;
    };
  });

  if (!appleSilicon || !intel) {
    return (
      <>
        <p className={downloadStyles.unavailable}>{copy.unavailable}</p>
        <a
          className={PRIMARY}
          href={localizePath(locale, '/download')}
          onClick={(event) => {
            if (
              window.location.hash &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              window.location.reload();
            }
          }}
        >
          {copy.tryAgain}
        </a>
      </>
    );
  }

  const installers = { appleSilicon, intel };
  const detected =
    device === 'appleSilicon' || device === 'intel' ? device : null;
  const unsupported = device === 'other';
  const showOtherVersion = Boolean(detected) || unsupported;
  const alternatives: Chip[] =
    detected === 'appleSilicon'
      ? ['intel']
      : detected === 'intel'
        ? ['appleSilicon']
        : ['appleSilicon', 'intel'];

  function handleDownload(event: MouseEvent<HTMLAnchorElement>, chip: Chip) {
    recordClick(chip === 'appleSilicon' ? 'aarch64' : 'x86_64');
    celebrateDownload(event.currentTarget);
  }

  return (
    <div className={downloadStyles.options}>
      {unsupported && (
        <button
          type='button'
          className={`${SECONDARY} ${downloadStyles.unsupported}`}
          disabled
        >
          {copy.unsupported}
        </button>
      )}
      {detected && (
        <a
          className={PRIMARY}
          href={installers[detected]}
          onClick={(event) => handleDownload(event, detected)}
          onAuxClick={(event) => {
            if (event.button === 1) handleDownload(event, detected);
          }}
        >
          <AppleMark className='action-mark' />
          {downloadFor(detected)}
        </a>
      )}
      <details className={downloadStyles.versions}>
        <summary
          className={
            showOtherVersion
              ? downloadStyles.disclosure
              : `${PRIMARY} ${downloadStyles.choose}`
          }
        >
          {showOtherVersion ? copy.otherVersion : copy.chooseVersion}
        </summary>
        <div className={downloadStyles.alternatives}>
          {alternatives.map((chip) => (
            <a
              key={chip}
              className={SECONDARY}
              href={installers[chip]}
              onClick={(event) => handleDownload(event, chip)}
              onAuxClick={(event) => {
                if (event.button === 1) handleDownload(event, chip);
              }}
            >
              {downloadFor(chip)}
            </a>
          ))}
          {!detected && <p className={downloadStyles.hint}>{copy.chipHint}</p>}
        </div>
      </details>
    </div>
  );
}
