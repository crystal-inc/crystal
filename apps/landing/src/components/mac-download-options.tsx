'use client';

import { useMountEffect } from '@repo/shared/react';
import { useState } from 'react';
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
  version,
}: {
  appleSilicon: string;
  intel: string;
  version: string;
}) {
  const [device, setDevice] = useState<Device | null>(null);
  useMountEffect(() => {
    let mounted = true;
    void detectDevice(navigator).then((result) => {
      if (mounted) setDevice(result);
    });
    return () => {
      mounted = false;
    };
  });

  const installers = { appleSilicon, intel };
  const detected =
    device === 'appleSilicon' || device === 'intel' ? device : null;
  const alternatives: Chip[] =
    detected === 'appleSilicon'
      ? ['intel']
      : detected === 'intel'
        ? ['appleSilicon']
        : ['appleSilicon', 'intel'];

  return (
    <>
      <p className={styles.description}>
        Version {version}.
        {device === 'other' &&
          ' Open this page on your Mac to install Crystal.'}
      </p>
      <div className={downloadStyles.options}>
        {detected && (
          <a className={styles.submit} href={installers[detected]}>
            Download for {chipNames[detected]}
          </a>
        )}
        <details className={downloadStyles.versions}>
          <summary
            className={
              detected
                ? downloadStyles.disclosure
                : `${styles.submit} ${downloadStyles.choose}`
            }
          >
            {detected ? 'Other version' : 'Choose your Mac version'}
          </summary>
          <div className={downloadStyles.alternatives}>
            {alternatives.map((chip) => (
              <a
                key={chip}
                className={downloadStyles.secondary}
                href={installers[chip]}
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
    </>
  );
}
