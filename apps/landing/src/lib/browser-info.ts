import { operatingSystem } from './visitor-client';

export type BrowserInfo = Navigator & {
  userAgentData?: {
    platform: string;
    getHighEntropyValues?: (
      hints: string[],
    ) => Promise<{ architecture?: string }>;
  };
};

export function isMac(browser: BrowserInfo): boolean {
  if (browser.userAgentData?.platform) {
    return browser.userAgentData.platform === 'macOS';
  }
  // iPadOS can report a desktop macOS user agent.
  return (
    operatingSystem(browser.userAgent) === 'Mac OS X' &&
    !/\bMobile\b/.test(browser.userAgent) &&
    browser.maxTouchPoints <= 1
  );
}

/** The processor's family, where the browser tells it: Chromium's do. */
export async function processorFamily(
  browser: BrowserInfo,
): Promise<'arm' | 'x86' | undefined> {
  try {
    const details = await browser.userAgentData?.getHighEntropyValues?.([
      'architecture',
    ]);
    const family = details?.architecture;
    if (family === 'arm' || family === 'x86') return family;
  } catch {
    // Browser settings can withhold it.
  }
}
