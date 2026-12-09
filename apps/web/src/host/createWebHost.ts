import type {
  ClientHost,
  NavigationHost,
  PickedFile,
  PickFilesRequest,
  PickFilesResult,
} from '@repo/product/platform';
import type { SceneRasterizerHostFactoryV1 } from '@repo/renderer';
import { createDetachedRenderCoreHost } from './detached-renderer/createDetachedRenderCoreHost.web';
import { downloadBlob } from './downloadBlob';
import { createImagePreparationWorker } from './image-preparation/imagePreparationClient';
import { loadRenderCore } from './loadRenderCore.web';
import { MCP_LOCAL_ORIGIN } from '@repo/api-contracts/mcp-host/relay';

function createBrowserNavigation(): NavigationHost {
  return {
    currentPath: () => window.location.pathname,
    currentQuery: () => window.location.search,
    currentHash: () => window.location.hash,
    replace: (path) => window.history.replaceState(null, '', path),
    push(path) {
      window.history.pushState(null, '', path);
    },
    back() {
      window.history.back();
    },
    forward() {
      window.history.forward();
    },
    subscribe(listener) {
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  };
}

interface CreateWebHostOptions {
  readonly detachedRenderer?: SceneRasterizerHostFactoryV1;
}

function browserFile(file: File): PickedFile {
  return {
    name: file.name,
    size: file.size,
    mediaType: file.type || undefined,
    toFile: async () => file,
  };
}

function acceptValue(request: PickFilesRequest): string {
  return (request.filters ?? [])
    .flatMap((filter) => [
      ...filter.extensions.map((extension) => `.${extension}`),
      ...(filter.mediaTypes ?? []),
    ])
    .join(',');
}

function pickBrowserFiles(request: PickFilesRequest): Promise<PickFilesResult> {
  if (request.kind === 'directory' || request.kind === 'file-or-directory')
    return Promise.resolve({
      status: 'failed',
      code: 'unavailable',
      retryable: false,
    });
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.hidden = true;
    input.multiple = request.selection === 'multiple';
    input.accept = acceptValue(request);

    let settled = false;
    const finish = (result: PickFilesResult) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(result);
    };

    input.addEventListener('change', () => {
      const selected = Array.from(input.files ?? []).map(browserFile);
      const [first, ...rest] = selected;
      if (!first) {
        finish({ status: 'cancelled' });
        return;
      }
      finish({ status: 'selected', files: [first, ...rest] });
    });
    input.addEventListener('cancel', () => finish({ status: 'cancelled' }));
    document.body.append(input);

    try {
      input.click();
    } catch (error) {
      console.error('Browser file selection failed', error);
      finish({ status: 'failed', code: 'system', retryable: true });
    }
  });
}

export function createWebHost(options: CreateWebHostOptions = {}): ClientHost {
  return {
    mcp: {
      relayOrigin: import.meta.env.VITE_MCP_RELAY_ORIGIN || MCP_LOCAL_ORIGIN,
    },
    navigation: createBrowserNavigation(),
    publicApplicationOrigin: () =>
      ['http:', 'https:'].includes(window.location.protocol)
        ? window.location.origin
        : null,
    files: {
      pickFiles: pickBrowserFiles,
      async save(data, filename, mimeType) {
        try {
          downloadBlob(data, filename, mimeType);
          return 'saved';
        } catch (error) {
          console.error('Browser file save failed', error);
          return 'failed';
        }
      },
    },
    runtimeInfo: {
      platform: 'web',
      build: import.meta.env.VITE_APP_BUILD || 'development',
    },
    renderer: {
      kind: 'wasm',
      load: (canvas, callbacks) =>
        loadRenderCore(canvas, callbacks, {
          imagePreparationWorker: createImagePreparationWorker,
        }),
    },
    detachedRenderer:
      options.detachedRenderer ?? createDetachedRenderCoreHost(),
    configureViewport: () => () => {},
    // A browser page gets the HttpOnly cookie pair and nothing its script could read.
    sessionCarrier: { kind: 'cookie' },
  };
}
