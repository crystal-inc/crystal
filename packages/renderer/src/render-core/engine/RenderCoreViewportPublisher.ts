import type { RenderCoreHost } from '../RenderCoreHost';
import type { ProgramPointerSample } from './ProgramPointerTracker';

type ViewportCore = Pick<
  RenderCoreHost,
  'setViewport' | 'setChrome' | 'setBackground' | 'setProgramPointer'
>;

export interface RenderCoreViewportPublisherHost {
  getCore(): ViewportCore | null;
  getCanvas(): Pick<HTMLCanvasElement, 'width' | 'height'> | null;
}

/**
 * The camera render-core is given for an editor viewport: render-core takes
 * the offset in world units, the editor keeps it in screen pixels.
 */
export function renderCoreCamera(
  x: number,
  y: number,
  scale: number,
): { x: number; y: number; scale: number } {
  return {
    x: scale > 0 ? x / scale : 0,
    y: scale > 0 ? y / scale : 0,
    scale,
  };
}

interface CameraPush {
  x: number;
  y: number;
  scale: number;
  width: number;
  height: number;
  dpr: number;
}

interface BackgroundPush {
  background: number;
  dot: number;
  pattern: number;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Publishes viewport-adjacent state while remembering what the core already has. */
export class RenderCoreViewportPublisher {
  private readonly host: RenderCoreViewportPublisherHost;
  private dpr = 1;
  private lastCamera: CameraPush | null = null;
  private lastBackground: BackgroundPush | null = null;
  private lastChrome: Uint8Array | null = null;
  private lastProgramPointer: ProgramPointerSample | null = null;

  constructor(host: RenderCoreViewportPublisherHost) {
    this.host = host;
  }

  setDevicePixelRatio(dpr: number): void {
    this.dpr = dpr;
  }

  publishCamera(x: number, y: number, scale: number): void {
    const core = this.host.getCore();
    const canvas = this.host.getCanvas();
    if (!core || !canvas) return;

    const next: CameraPush = {
      ...renderCoreCamera(x, y, scale),
      width: canvas.width,
      height: canvas.height,
      dpr: this.dpr,
    };
    const last = this.lastCamera;
    if (
      last &&
      last.x === next.x &&
      last.y === next.y &&
      last.scale === next.scale &&
      last.width === next.width &&
      last.height === next.height &&
      last.dpr === next.dpr
    ) {
      return;
    }

    this.lastCamera = next;
    core.setViewport(
      next.x,
      next.y,
      next.scale,
      next.width,
      next.height,
      next.dpr,
    );
  }

  publishChrome(chrome: Uint8Array): void {
    const core = this.host.getCore();
    if (!core) return;
    if (this.lastChrome && bytesEqual(this.lastChrome, chrome)) return;
    this.lastChrome = chrome;
    core.setChrome(chrome);
  }

  publishBackground(background: number, dot: number, pattern: number): void {
    const core = this.host.getCore();
    if (!core) return;
    const last = this.lastBackground;
    if (
      last &&
      last.background === background &&
      last.dot === dot &&
      last.pattern === pattern
    ) {
      return;
    }
    this.lastBackground = { background, dot, pattern };
    core.setBackground(background, dot, pattern);
  }

  /** Push the pointer programs read, when it differs from what the core has. */
  publishProgramPointer(pointer: ProgramPointerSample): void {
    const core = this.host.getCore();
    if (!core?.setProgramPointer) return;
    const last = this.lastProgramPointer;
    if (
      last &&
      last.worldX === pointer.worldX &&
      last.worldY === pointer.worldY &&
      last.flags === pointer.flags
    ) {
      return;
    }
    this.lastProgramPointer = pointer;
    core.setProgramPointer(pointer.worldX, pointer.worldY, pointer.flags);
  }

  reset(scope: 'all' | 'chrome' = 'all'): void {
    this.lastChrome = null;
    if (scope === 'chrome') return;
    this.lastCamera = null;
    this.lastBackground = null;
    this.lastProgramPointer = null;
  }
}
