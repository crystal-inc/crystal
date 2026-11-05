import {
  invertAffine,
  mapAffinePoint,
  screenToWorld,
  type Point,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import {
  hitTest,
  nodeSceneTarget,
  resolveInstanceTree,
  type SceneTarget,
} from '@repo/engine/scene';
import { hitTestInstanceTree } from './helpers/hitTestInstanceTree';
import { countedResolveSceneTarget } from './helpers/countedResolveSceneTarget';
import { drawnSceneRead } from './helpers/drawnSceneRead';
import { instanceEffectiveHitBox } from '../selection/projectSceneSelection';
import type { RGBA } from '@repo/paint';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from './InteractionLayer';
import type { InteractionMode } from '../types';
import type { CursorManager } from '../systems/CursorManager';

/** Top-left-origin DEVICE pixels of the painted surface, including native IPC. */
export type PixelSampler = (
  x: number,
  y: number,
) => RGBA | null | Promise<RGBA | null>;

export type PixelRegionSampler = (
  x: number,
  y: number,
  width: number,
  height: number,
) => Uint8Array | null | Promise<Uint8Array | null>;

export interface EyedropperNeighborhood {
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly centerX: number;
  readonly centerY: number;
}

export interface EyedropperSample {
  readonly color: RGBA;
  readonly clientX: number;
  readonly clientY: number;
  readonly shiftKey: boolean;
  readonly createToken?: boolean;
  readonly formattedValue?: string;
  readonly sourceTarget?: SceneTarget;
  readonly sourceLocalPoint?: Point;
  readonly neighborhood?: EyedropperNeighborhood;
}

export interface EyedropperSession {
  onPick(color: RGBA, sample: EyedropperSample): void;
  onCancel(): void;
  onPreview?(sample: EyedropperSample | null): void;
}

export class EyedropperHandler extends BaseInputHandler {
  readonly name = 'EyedropperHandler';
  readonly priority = 200;
  private session: EyedropperSession | null = null;
  private generation = 0;
  private previewRequest = 0;
  private picking = false;
  private lastPoint: Point | null = null;

  private readonly samplePixel: PixelSampler;
  private readonly sampleRegion?: PixelRegionSampler;

  constructor(samplePixel: PixelSampler, sampleRegion?: PixelRegionSampler) {
    super();
    this.samplePixel = samplePixel;
    this.sampleRegion = sampleRegion;
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'eyedropper' && this.session !== null;
  }

  canHandle(event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return this.session !== null && event.button === 0;
  }

  activate(
    onPick: EyedropperSession['onPick'],
    onCancel: () => void,
    onPreview?: EyedropperSession['onPreview'],
  ): void {
    this.cancel();
    this.session = { onPick, onCancel, onPreview };
    this.context
      .getPlugin<CursorManager>('cursorManager')
      ?.setTemporary('none');
  }

  async onPointerDown(
    event: PointerEvent,
    _canvas: HTMLCanvasElement,
  ): Promise<void> {
    const session = this.session;
    if (!session || this.picking) return;
    this.picking = true;
    const generation = this.generation;
    ++this.previewRequest;
    const color = await this.pickColor(event.clientX, event.clientY);
    if (this.generation !== generation || this.session !== session) return;
    this.deactivate();
    if (color) session.onPick(color, this.sample(color, event));
    else session.onCancel();
  }

  /** Confirm the current canvas point using the same guarded read as a click. */
  async pickCurrentSample(event: KeyboardEvent): Promise<void> {
    const point = this.lastPoint;
    if (!point || !this.session) return;
    await this.onPointerDown(
      new PointerEvent('pointerdown', {
        clientX: point.x,
        clientY: point.y,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        button: 0,
      }),
      this.context.canvas,
    );
  }

  async onPointerMove(
    event: PointerEvent,
    _canvas: HTMLCanvasElement,
  ): Promise<void> {
    const session = this.session;
    if (!session || this.picking) return;
    this.lastPoint = { x: event.clientX, y: event.clientY };
    this.context
      .getPlugin<CursorManager>('cursorManager')
      ?.setTemporary('none');
    const generation = this.generation;
    const request = ++this.previewRequest;
    const preview = await this.pickPreview(event);
    if (
      this.generation !== generation ||
      this.session !== session ||
      request !== this.previewRequest
    )
      return;
    session.onPreview?.(preview);
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  onEscape(_context: EscapeContext): EscapeResolution {
    this.cancel();
    return { handled: true, releasePointer: true };
  }

  onCancel(): void {
    this.cancel();
  }

  private sample(
    color: RGBA,
    event: PointerEvent,
    resolveSource = true,
  ): EyedropperSample {
    const source =
      resolveSource && event.shiftKey && !event.metaKey && !event.ctrlKey
        ? this.sourceAt(event.clientX, event.clientY)
        : undefined;
    return {
      color,
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
      createToken: event.shiftKey && (event.metaKey || event.ctrlKey),
      sourceTarget: source?.target,
      sourceLocalPoint: source?.localPoint,
    };
  }

  private sourceAt(
    clientX: number,
    clientY: number,
  ): { target: SceneTarget; localPoint?: Point } | undefined {
    const state = this.context.state;
    const read = drawnSceneRead(this.context);
    const graph = read.graph;
    const rect = this.context.canvas.getBoundingClientRect();
    const point = screenToWorld(
      clientX - rect.left,
      clientY - rect.top,
      state.getViewport(),
    );
    const id = hitTest(
      graph,
      point,
      0,
      undefined,
      undefined,
      0,
      instanceEffectiveHitBox(read),
    );
    if (!id) return undefined;
    const node = graph.getNode(id);
    const target = nodeSceneTarget(id);
    let resolved = countedResolveSceneTarget({
      ...read,
      target,
    });
    if (node && hasComponent(node, 'instance')) {
      const tree = resolveInstanceTree({
        ...read,
        instanceId: id,
      });
      const layer = tree && hitTestInstanceTree(tree, point);
      if (layer) resolved = layer;
    }
    if (!resolved) return { target };
    try {
      return {
        target: resolved.target,
        localPoint: mapAffinePoint(invertAffine(resolved.worldAffine), point),
      };
    } catch {
      return { target: resolved.target };
    }
  }

  private devicePoint(
    clientX: number,
    clientY: number,
  ): { x: number; y: number } | null {
    const canvas = this.context.canvas;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.floor((clientX - rect.left) * (canvas.width / rect.width));
    const y = Math.floor((clientY - rect.top) * (canvas.height / rect.height));
    return x < 0 || y < 0 || x >= canvas.width || y >= canvas.height
      ? null
      : { x, y };
  }

  private async pickPreview(
    event: PointerEvent,
  ): Promise<EyedropperSample | null> {
    if (!this.sampleRegion) {
      const color = await this.pickColor(event.clientX, event.clientY);
      return color ? this.sample(color, event, false) : null;
    }
    const point = this.devicePoint(event.clientX, event.clientY);
    if (!point) return null;
    const left = Math.max(0, point.x - 3);
    const top = Math.max(0, point.y - 3);
    const width = Math.min(
      this.context.canvas.width - left,
      point.x + 4 - left,
    );
    const height = Math.min(
      this.context.canvas.height - top,
      point.y + 4 - top,
    );
    try {
      const pixels = await this.sampleRegion(left, top, width, height);
      if (!pixels || pixels.length !== width * height * 4) return null;
      const centerX = point.x - left;
      const centerY = point.y - top;
      const index = (centerY * width + centerX) * 4;
      const color = {
        r: pixels[index]! / 255,
        g: pixels[index + 1]! / 255,
        b: pixels[index + 2]! / 255,
        a: pixels[index + 3]! / 255,
      };
      return {
        ...this.sample(color, event, false),
        neighborhood: { pixels, width, height, centerX, centerY },
      };
    } catch {
      return null;
    }
  }

  private async pickColor(
    clientX: number,
    clientY: number,
  ): Promise<RGBA | null> {
    const point = this.devicePoint(clientX, clientY);
    if (!point) return null;
    try {
      return await this.samplePixel(point.x, point.y);
    } catch {
      // A disposed native host or failed read cancels this session, never leaks
      // an unhandled rejection or re-enters a newer sampling session.
      return null;
    }
  }

  private deactivate(): void {
    ++this.generation;
    ++this.previewRequest;
    this.picking = false;
    this.lastPoint = null;
    this.session = null;
    this.context.getPlugin<CursorManager>('cursorManager')?.resetTemporary();
  }

  cancel(): void {
    const session = this.session;
    this.deactivate();
    session?.onCancel();
  }

  isInteractionActive(): boolean {
    return this.session !== null;
  }
  isEscapeActive(): boolean {
    return this.isInteractionActive();
  }
  destroy(): void {
    this.cancel();
  }
}
