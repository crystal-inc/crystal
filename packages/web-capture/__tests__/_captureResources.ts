import type { Page } from 'playwright';
import {
  capturedResourceByteLimit,
  withinMs,
  type CaptureLimits,
} from '../src';

type ResourceKind = 'Image' | 'Font' | 'Stylesheet';

interface LoadedResource {
  kind: ResourceKind;
  url: string;
  requestId: string;
  mime: string;
  status: number;
  decodedBytes: number;
  failed: boolean;
  completed: Promise<void>;
  finish: () => void;
}

export interface CaptureResources {
  readDataUrl(url: string, kind: ResourceKind): Promise<string | null>;
  readStyleSheets(): Promise<{ url: string; text: string }[]>;
  dispose(): void;
}

/**
 * The test host's reader of responses the page already loaded: a port of the server's CDP
 * observer (`capture-resources.ts`), so the Playwright test host answers `readLoadedAsset` and
 * `readStyleSheets` the way the production server host does. Attach before navigating.
 */
export async function observeCaptureResources(
  page: Page,
  limits: CaptureLimits,
): Promise<CaptureResources> {
  const session = await page.context().newCDPSession(page);
  const byRequest = new Map<string, LoadedResource>();
  const byUrl = new Map<string, LoadedResource>();
  let disposed = false;
  session.on('Network.requestWillBeSent', (event) => {
    const kind =
      event.type === 'Image' ||
      event.type === 'Font' ||
      event.type === 'Stylesheet'
        ? event.type
        : null;
    if (disposed || !kind) return;
    let resource = byRequest.get(event.requestId);
    if (!resource) {
      let finish = () => {};
      const completed = new Promise<void>((resolve) => {
        finish = resolve;
      });
      resource = {
        kind,
        url: event.request.url,
        requestId: event.requestId,
        mime: '',
        status: 0,
        decodedBytes: 0,
        failed: false,
        completed,
        finish,
      };
      byRequest.set(event.requestId, resource);
    }
    byUrl.set(event.request.url, resource);
  });
  session.on('Network.responseReceived', (event) => {
    const resource = byRequest.get(event.requestId);
    if (!resource || disposed) return;
    resource.url = event.response.url;
    resource.mime = event.response.mimeType;
    resource.status = event.response.status;
    byUrl.set(event.response.url, resource);
  });
  session.on('Network.dataReceived', (event) => {
    const resource = byRequest.get(event.requestId);
    if (resource && !disposed) resource.decodedBytes += event.dataLength;
  });
  session.on('Network.loadingFinished', (event) =>
    byRequest.get(event.requestId)?.finish(),
  );
  session.on('Network.loadingFailed', (event) => {
    const resource = byRequest.get(event.requestId);
    if (resource) {
      resource.failed = true;
      resource.finish();
    }
  });
  await session.send('Network.enable', {
    maxResourceBufferSize: Math.max(
      limits.maxSingleResourceBytes,
      limits.maxImageBytes,
    ),
    maxTotalBufferSize: limits.maxRetainedResourceBytes,
  });
  const readBody = async (resource: LoadedResource): Promise<Buffer | null> => {
    const maxBytes = capturedResourceByteLimit(limits, resource.kind);
    try {
      await withinMs(
        resource.completed,
        limits.maxEvaluateMs,
        'loaded resource completion',
      );
      if (
        disposed ||
        resource.failed ||
        resource.status < 200 ||
        resource.status >= 300 ||
        resource.decodedBytes > maxBytes
      )
        return null;
      const body = await session.send('Network.getResponseBody', {
        requestId: resource.requestId,
      });
      const bytes = Buffer.from(
        body.body,
        body.base64Encoded ? 'base64' : 'utf8',
      );
      return bytes.byteLength > maxBytes ? null : bytes;
    } catch {
      return null;
    }
  };
  return {
    async readDataUrl(url, kind) {
      const resource = byUrl.get(url);
      if (
        !resource ||
        disposed ||
        resource.kind !== kind ||
        (kind === 'Image' && !resource.mime.startsWith('image/'))
      )
        return null;
      const bytes = await readBody(resource);
      return bytes
        ? `data:${resource.mime};base64,${bytes.toString('base64')}`
        : null;
    },
    async readStyleSheets() {
      const sheets: { url: string; text: string }[] = [];
      for (const resource of byRequest.values()) {
        if (resource.kind !== 'Stylesheet') continue;
        const bytes = await readBody(resource);
        if (bytes)
          sheets.push({ url: resource.url, text: bytes.toString('utf8') });
      }
      return sheets;
    },
    dispose() {
      disposed = true;
      for (const resource of byRequest.values()) resource.finish();
      void session.detach().catch(() => {});
    },
  };
}
