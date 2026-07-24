import type { RenderCoreHost } from '@repo/renderer';

export type SaveResult = 'saved' | 'cancelled' | 'failed';

export interface NavigationHost {
  currentPath(): string;
  push(path: string): void;
  subscribe(listener: () => void): () => void;
}

export interface FileHost {
  save(
    data: Blob | Uint8Array | string,
    filename: string,
    mimeType: string,
  ): Promise<SaveResult>;
}

export interface NativeRenderCoreHost extends RenderCoreHost {
  setCanvasRect(
    x: number,
    y: number,
    w: number,
    h: number,
    dpr: number,
    viewportH: number,
  ): void;
  teardown(): void;
}

export type RendererHost =
  | { kind: 'wasm' }
  | {
      kind: 'native';
      createHost(options: {
        onReady(): void;
        onHostDead(reason: string): void;
      }): NativeRenderCoreHost;
    };

export interface ClientHost {
  navigation: NavigationHost;
  files: FileHost;
  renderer: RendererHost;
  configureViewport(document: Document): () => void;
}
