import { operatingSystem } from './visitor-client';

export type BrowserInfo = Navigator & {
  userAgentData?: {
    platform: string;
    getHighEntropyValues?: (
      hints: string[],
    ) => Promise<{ architecture?: string; bitness?: string }>;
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

async function processorHints(browser: BrowserInfo, hints: string[]) {
  try {
    return await browser.userAgentData?.getHighEntropyValues?.(hints);
  } catch {
    // Browser settings can withhold them.
  }
}

/** The processor's family, where the browser tells it: Chromium's do. */
export async function processorFamily(
  browser: BrowserInfo,
): Promise<'arm' | 'x86' | undefined> {
  const family = (await processorHints(browser, ['architecture']))
    ?.architecture;
  if (family === 'arm' || family === 'x86') return family;
}

/** The 64-bit processor a build would need; nothing for a 32-bit one. */
export async function processorArch(
  browser: BrowserInfo,
): Promise<'arm64' | 'x64' | undefined> {
  const hints = await processorHints(browser, ['architecture', 'bitness']);
  if (hints?.bitness !== '64') return;
  if (hints.architecture === 'arm') return 'arm64';
  if (hints.architecture === 'x86') return 'x64';
}
