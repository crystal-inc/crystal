import type { RenderCoreHost } from '@repo/renderer';

export type SaveResult = 'saved' | 'cancelled' | 'failed';

export interface NavigationHost {
  currentPath(): string;
  push(path: string): void;
  /** Step one entry back in the host's history stack. */
  back(): void;
  /** Step one entry forward in the host's history stack. */
  forward(): void;
  subscribe(listener: () => void): () => void;
}

export interface FileHost {
  save(
    data: Blob | Uint8Array | string,
    filename: string,
    mimeType: string,
  ): Promise<SaveResult>;
}

export type ToolbarGlassRole = 'bar' | 'selection' | 'auxiliary';

export interface ToolbarGlassRect {
  role: ToolbarGlassRole;
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadius: number;
}

export type ToolbarGlassMode = 'liquid' | 'vibrancy' | 'unavailable';

export interface ToolbarGlassHost {
  sync(rects: readonly ToolbarGlassRect[], viewportHeight: number): Promise<ToolbarGlassMode>;
  clear(): Promise<void>;
}

export interface NativeRenderCoreHost extends RenderCoreHost {
  /**
   * Show or hide the native canvas layer — lifecycle, not geometry.
   *
   * The OS keeps the layer sized, so the product never reports a rect: that would
   * tie the layer to a measurement only the webview can take, and its layout
   * trails a live window resize.
   */
  setCanvasActive(active: boolean): void;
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
  /** Present only when the shell can place native glass below the webview. */
  toolbarGlass?: ToolbarGlassHost;
}
