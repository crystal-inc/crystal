import { screenToWorld, screenDistanceToWorld } from '@repo/engine/geometry';
import { createImageNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { insertAtWorldPoint } from '@repo/engine/operations';
import { parseSvg } from '@repo/engine/svg-import';
import { SVG_MIME, isSvgFile, isImageFile, isImageMime, looksLikeSvgMarkup } from '@repo/shared';
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';

const DEFAULT_IMAGE_SIZE_PX = 400;

/** Normalised drop / paste payload — produced by detection, consumed by placement. */
type Payload =
  | { kind: 'svg-text'; text: string }
  | { kind: 'svg-file'; file: File }
  | { kind: 'image-file'; file: File };

const COMMIT_LABEL: Record<Payload['kind'], string> = {
  'svg-text': 'Paste SVG',
  'svg-file': 'Drop SVG',
  'image-file': 'Drop image',
};

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target!.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return createImageBitmap(file).then((bitmap) => {
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  });
}

/**
 * Detect a payload from clipboard items. Priority order:
 *   1. inline SVG markup pasted as text (text/plain or text/html starting with `<svg`)
 *   2. SVG file in the clipboard (image/svg+xml)
 *   3. any other image file
 */
async function detectPaste(items: DataTransferItemList): Promise<Payload | null> {
  const itemArr = Array.from(items);
  console.log('[clipboard] detectPaste items:', itemArr.map((i) => ({ kind: i.kind, type: i.type })));

  // DataTransferItem objects are only valid during the synchronous part of
  // the paste event dispatch — once we `await`, the browser invalidates
  // them and subsequent `.getAsString` / `.getAsFile` / `.type` reads return
  // empty/null. Capture everything we might need in one synchronous pass,
  // *then* await.
  const stringReads: { type: string; promise: Promise<string> }[] = [];
  let svgFile: File | null = null;
  let imgFile: File | null = null;
  for (const item of itemArr) {
    if (item.kind === 'string') {
      if (item.type === 'text/plain' || item.type === 'text/html') {
        stringReads.push({ type: item.type, promise: new Promise<string>((res) => item.getAsString(res)) });
      }
    } else if (item.kind === 'file') {
      const f = item.getAsFile();
      if (!f) continue;
      if (item.type === SVG_MIME) svgFile ??= f;
      else if (isImageMime(item.type)) imgFile ??= f;
    }
  }
  console.log('[clipboard] synchronous capture: string reads queued:', stringReads.length, 'svgFile:', svgFile?.name ?? null, 'imgFile:', imgFile?.name ?? null);

  const texts = await Promise.all(stringReads.map((r) => r.promise));
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i]!;
    const mime = stringReads[i]!.type;
    const preview = t.length > 120 ? t.slice(0, 120) + '…' : t;
    const matches = looksLikeSvgMarkup(t);
    console.log(`[clipboard] string[${i}] type=${mime} len=${t.length} matchesSvg=${matches} preview=${JSON.stringify(preview)}`);
    if (matches) return { kind: 'svg-text', text: t };
  }
  // TODO(text-node): once the renderer has a TextShape + font registry
  // (see TODO in @repo/engine/svg-import walker.ts case 'text'), any
  // remaining non-empty `text` here should produce a `kind: 'text'`
  // payload that emits an engine `text` node at the drop point. Until
  // then we drop plain-text pastes silently — the alternative would be
  // to outline glyphs the way the SVG <text> path did, which we just
  // tore out.
  if (svgFile) return { kind: 'svg-file', file: svgFile };
  if (imgFile) return { kind: 'image-file', file: imgFile };
  console.log('[clipboard] detectPaste → null (no payload matched)');
  return null;
}

/** Detect a payload from a single dropped file. */
function detectDrop(file: File): Payload | null {
  if (isSvgFile(file)) return { kind: 'svg-file', file };
  if (isImageFile(file)) return { kind: 'image-file', file };
  return null;
}

export class ClipboardHandler extends BaseInputHandler {
  readonly name = 'clipboard';
  readonly priority = 0;

  private onPaste!: (e: ClipboardEvent) => Promise<void>;
  private onDrop!: (e: DragEvent) => Promise<void>;
  private onDragOver!: (e: DragEvent) => void;

  isActiveInMode(_mode: InteractionMode): boolean { return true; }
  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean { return false; }
  onPointerDown(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  init(context: EngineContext): void {
    super.init(context);

    this.onPaste = async (e: ClipboardEvent): Promise<void> => {
      console.log('[clipboard] onPaste fired, target=', e.target);
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        console.log('[clipboard] onPaste skipped — target is input/textarea');
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) {
        console.log('[clipboard] onPaste skipped — no clipboardData.items');
        return;
      }
      const payload = await detectPaste(items);
      if (!payload) {
        console.log('[clipboard] onPaste detectPaste returned null — nothing to place');
        return;
      }
      console.log('[clipboard] payload detected:', payload.kind);
      e.preventDefault();
      try {
        await this.placePayload(payload, this.worldAt(null));
        console.log('[clipboard] placePayload completed');
      } catch (err) {
        console.error('[clipboard] placePayload threw:', err);
      }
    };

    this.onDrop = async (e: DragEvent): Promise<void> => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      console.log('[clipboard] onDrop file=', file?.name, 'type=', file?.type);
      if (!file) return;
      const payload = detectDrop(file);
      if (!payload) {
        console.log('[clipboard] onDrop detectDrop returned null — file type not handled');
        return;
      }
      console.log('[clipboard] drop payload:', payload.kind);
      try {
        await this.placePayload(payload, this.worldAt(e));
        console.log('[clipboard] drop placePayload completed');
      } catch (err) {
        console.error('[clipboard] drop placePayload threw:', err);
      }
    };

    this.onDragOver = (e: DragEvent): void => {
      e.preventDefault();
    };

    window.addEventListener('paste', this.onPaste);
    context.canvas.addEventListener('drop', this.onDrop);
    context.canvas.addEventListener('dragover', this.onDragOver);
  }

  /**
   * World-space landing point. `null` → canvas centre (paste path, which has
   * no cursor). Otherwise → the event's cursor position, in world coords.
   */
  private worldAt(e: { clientX: number; clientY: number } | null): { x: number; y: number } {
    const rect = this.context.canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const x = e ? e.clientX - rect.left : rect.width / 2;
    const y = e ? e.clientY - rect.top : rect.height / 2;
    return screenToWorld(x, y, viewport);
  }

  private async payloadToNode(payload: Payload): Promise<BaseNode> {
    switch (payload.kind) {
      case 'svg-text': {
        console.log('[clipboard] parseSvg input length:', payload.text.length);
        const { tree, skipReport } = await parseSvg(payload.text);
        console.log('[clipboard] parseSvg → tree id=', tree.id, 'type=', tree.type, 'skipped=', skipReport.skipped);
        return tree;
      }
      case 'svg-file': {
        const text = await payload.file.text();
        console.log('[clipboard] svg-file text length:', text.length);
        const { tree, skipReport } = await parseSvg(text);
        console.log('[clipboard] parseSvg(file) → tree id=', tree.id, 'skipped=', skipReport.skipped);
        return tree;
      }
      case 'image-file': {
        const [src, { width, height }] = await Promise.all([
          readFileAsDataURL(payload.file),
          getImageDimensions(payload.file),
        ]);
        console.log('[clipboard] image-file decoded:', width, 'x', height);
        const viewport = this.context.state.getViewport();
        const maxSize = screenDistanceToWorld(DEFAULT_IMAGE_SIZE_PX, viewport);
        // The 0,0 position is overwritten by insertAtWorldPoint; we just need
        // a correctly-sized image node here.
        return createImageNode(src, width, height, 0, 0, maxSize);
      }
    }
  }

  private async placePayload(payload: Payload, world: { x: number; y: number }): Promise<void> {
    console.log('[clipboard] placePayload start kind=', payload.kind, 'world=', world);
    const node = await this.payloadToNode(payload);
    const state = this.context.state;
    await state.commit(COMMIT_LABEL[payload.kind], () => {
      const id = insertAtWorldPoint(state.getGraph(), node, world.x, world.y);
      console.log('[clipboard] inserted node id=', id);
      state.select([node.id]);
    });
  }

  destroy(): void {
    window.removeEventListener('paste', this.onPaste);
    this.context.canvas.removeEventListener('drop', this.onDrop);
    this.context.canvas.removeEventListener('dragover', this.onDragOver);
  }
}
