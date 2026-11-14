'use client';

import { useMountEffect } from '@repo/shared/react';
import { useState, type MouseEvent } from 'react';
import { celebrateDownload } from './download-confetti';
import { useDownloadEvents } from './use-download-events';
import styles from './waitlist-screen.module.css';
import downloadStyles from './mac-download-options.module.css';

type Chip = 'appleSilicon' | 'intel';
type Device = Chip | 'mac' | 'other';

type BrowserInfo = Navigator & {
  userAgentData?: {
    platform: string;
    getHighEntropyValues?: (
      hints: string[],
    ) => Promise<{ architecture?: string }>;
  };
};

const chipNames: Record<Chip, string> = {
  appleSilicon: 'Apple Silicon',
  intel: 'Intel',
};

function isMac(browser: BrowserInfo): boolean {
  if (browser.userAgentData?.platform) {
    return browser.userAgentData.platform === 'macOS';
  }
  // iPadOS can report a desktop macOS user agent.
  return (
    /\bMacintosh\b/.test(browser.userAgent) &&
    !/\bMobile\b/.test(browser.userAgent) &&
    browser.maxTouchPoints <= 1
  );
}

async function detectDevice(browser: BrowserInfo): Promise<Device> {
  if (!isMac(browser)) return 'other';

  try {
    const details = await browser.userAgentData?.getHighEntropyValues?.([
      'architecture',
    ]);
    if (details?.architecture === 'arm') return 'appleSilicon';
    if (details?.architecture === 'x86') return 'intel';
  } catch {
    // Browser settings can withhold architecture. Manual selection stays available.
  }
  return 'mac';
}

export function MacDownloadOptions({
  appleSilicon,
  intel,
}: {
  appleSilicon?: string;
  intel?: string;
}) {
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
        <p className={styles.description}>
          The Mac installers are temporarily unavailable.
        </p>
        <a
          className={styles.submit}
          href='/download'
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
          Try again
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
          className={`${styles.submit} ${downloadStyles.unsupported}`}
          disabled
        >
          Only macOS is supported
        </button>
      )}
      {detected && (
        <a
          className={styles.submit}
          href={installers[detected]}
          onClick={(event) => handleDownload(event, detected)}
          onAuxClick={(event) => {
            if (event.button === 1) handleDownload(event, detected);
          }}
          rel='noreferrer'
        >
          Download for {chipNames[detected]}
        </a>
      )}
      <details className={downloadStyles.versions}>
        <summary
          className={
            showOtherVersion
              ? downloadStyles.disclosure
              : `${styles.submit} ${downloadStyles.choose}`
          }
        >
          {showOtherVersion ? 'Other version' : 'Choose your Mac version'}
        </summary>
        <div className={downloadStyles.alternatives}>
          {alternatives.map((chip) => (
            <a
              key={chip}
              className={downloadStyles.secondary}
              href={installers[chip]}
              onClick={(event) => handleDownload(event, chip)}
              onAuxClick={(event) => {
                if (event.button === 1) handleDownload(event, chip);
              }}
              rel='noreferrer'
            >
              Download for {chipNames[chip]}
            </a>
          ))}
          {!detected && (
            <p className={downloadStyles.hint}>
              To find your chip, choose Apple menu → About This Mac.
            </p>
          )}
        </div>
      </details>
    </div>
  );
}
