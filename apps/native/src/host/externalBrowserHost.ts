import {
  normalizeBrowserUrl,
  type ExternalBrowserHost,
} from '@repo/product/platform';

type Invoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

/** OS IDs are opaque. Native rechecks URL handlers before launching a selected application. */
export function createExternalBrowserHost(invoke: Invoke): ExternalBrowserHost {
  return {
    async list(url) {
      const result = await invoke('browser_list_external_apps', {
        url: normalizeBrowserUrl(url),
      });
      if (!Array.isArray(result))
        throw new Error('Invalid system browser list.');
      return result.map((entry: unknown) => {
        if (
          typeof entry !== 'object' ||
          entry === null ||
          !('id' in entry) ||
          typeof entry.id !== 'string' ||
          !('name' in entry) ||
          typeof entry.name !== 'string'
        )
          throw new Error('Invalid system browser list.');
        const icon = 'icon' in entry ? entry.icon : undefined;
        if (
          icon !== undefined &&
          (typeof icon !== 'string' ||
            icon.length > 350_000 ||
            !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(icon))
        )
          throw new Error('Invalid system browser icon.');
        return { id: entry.id, name: entry.name, ...(icon ? { icon } : {}) };
      });
    },
    async open(url, applicationId) {
      await invoke('browser_open_external_app', {
        url: normalizeBrowserUrl(url),
        applicationId,
      });
    },
  };
}
