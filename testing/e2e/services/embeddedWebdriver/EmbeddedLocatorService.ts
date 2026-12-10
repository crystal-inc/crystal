import type { Capabilities, Services } from '@wdio/types';

type LookupCommand =
  | 'findElements'
  | 'findElementsFromElement'
  | 'findElementsFromShadowRoot';

export class EmbeddedLocatorService implements Services.ServiceInstance {
  before(
    _capabilities:
      | Capabilities.RequestedStandaloneCapabilities
      | Capabilities.RequestedMultiRemoteCapabilities,
    _specs: string[],
    browser: Pick<WebdriverIO.Browser, 'overwriteCommand'>,
  ): void {
    // tauri-plugin-wdio-webdriver 1.2.0 uses the same __wd_temp_ globals
    // for root, child and shadow plural lookups, then copies their results in
    // separate WebView evaluations. Concurrent requests can register another
    // lookup's elements under the returned IDs. Keep each protocol transaction
    // atomic at this provider boundary; single lookups use unique references.
    let tail: Promise<unknown> = Promise.resolve();
    const serialize = <T>(lookup: () => Promise<T>): Promise<T> => {
      const result = tail.then(lookup);
      tail = result.catch(() => undefined);
      return result;
    };
    // WDIO supports protocol overrides at runtime, but its overwriteCommand
    // declaration only lists high-level commands. Keep protocol arguments typed
    // here and bridge that declaration gap only when installing the override.
    const overwrite = <K extends LookupCommand>(
      name: K,
      replacement: (
        original: WebdriverIO.Browser[K],
        ...args: Parameters<WebdriverIO.Browser[K]>
      ) => Promise<unknown>,
    ): void => {
      Reflect.apply(browser.overwriteCommand, browser, [name, replacement]);
    };
    overwrite('findElements', (original, ...args) =>
      serialize(() => original(...args)),
    );
    overwrite('findElementsFromElement', (original, ...args) =>
      serialize(() => original(...args)),
    );
    overwrite('findElementsFromShadowRoot', (original, ...args) =>
      serialize(() => original(...args)),
    );
  }
}
